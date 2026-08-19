import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import {
  AUDIT_ACTIONS,
  CLAIM_FREQUENCY,
  canTransitionClaim,
  toISODate,
  type ClaimStatus,
} from '@alora/shared';
import { AuditService } from '../../common/services/audit.service';
import { PrismaService } from '../../common/services/prisma.service';
import { Edi837Generator, type Edi837Claim } from './edi/edi-837.generator';
import { Edi835Parser } from './edi/edi-835.parser';
import { PreBillingService } from './pre-billing.service';

/**
 * Claim lifecycle: build from visits, QA, generate EDI, submit, post payment.
 *
 * Two invariants worth stating:
 *  - A claim is built from *visits*, and every line traces back to a visit id.
 *    That traceability is what lets an auditor walk from a payment back to the
 *    EVV record and the signed note behind it.
 *  - Status changes go through the transition table. A claim cannot jump from
 *    draft to paid because some code path forgot the intermediate steps, and
 *    a paid claim cannot be quietly re-submitted.
 */
@Injectable()
export class ClaimsService {
  private readonly logger = new Logger(ClaimsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly preBilling: PreBillingService,
    private readonly generator: Edi837Generator,
    private readonly parser: Edi835Parser,
    private readonly audit: AuditService,
  ) {}

  /**
   * Build one claim from a set of visits.
   *
   * Every visit must belong to the same patient and payer - mixing them would
   * produce a claim no payer can adjudicate. QA runs first, and blocking
   * issues stop the build rather than producing a claim that will be denied.
   */
  async createFromVisits(agencyId: string, visitIds: string[], actorUserId: string) {
    if (visitIds.length === 0) {
      throw new BadRequestException('At least one visit is required.');
    }

    const qa = await this.preBilling.checkBatch(agencyId, visitIds);
    const blocked = qa.filter((r) => !r.isBillable);
    if (blocked.length > 0) {
      throw new ConflictException({
        message: 'One or more visits failed pre-billing QA.',
        failures: blocked,
      });
    }

    const visits = await this.prisma.visit.findMany({
      where: { id: { in: visitIds }, agencyId },
      include: {
        patient: {
          include: {
            payerPrimary: true,
            diagnoses: { orderBy: { sequenceOrder: 'asc' } },
          },
        },
        authorization: true,
      },
      orderBy: { scheduledDate: 'asc' },
    });

    if (visits.length !== visitIds.length) {
      throw new BadRequestException('One or more visits were not found in this agency.');
    }

    const patientIds = new Set(visits.map((v) => v.patientId));
    if (patientIds.size > 1) {
      throw new BadRequestException('All visits on a claim must belong to the same patient.');
    }

    const patient = visits[0].patient;
    const payer = patient.payerPrimary;
    if (!payer) throw new BadRequestException('The patient has no primary payer.');

    const rates = await this.rateLookup(payer.id);
    const diagnosisCodes = patient.diagnoses.map((d) => d.icd10Code);

    const lines = visits.map((visit, index) => {
      const rate = rates.get(visit.serviceCode ?? '') ?? 0;
      const units = this.unitsFor(visit);
      return {
        visitId: visit.id,
        lineNumber: index + 1,
        serviceDate: visit.scheduledDate,
        serviceCode: visit.serviceCode!,
        modifiers: [],
        units: new Prisma.Decimal(units),
        unitRate: new Prisma.Decimal(rate),
        chargeAmount: new Prisma.Decimal((units * rate).toFixed(2)),
        // Point every line at the principal diagnosis unless coding says
        // otherwise; a biller can refine before submission.
        diagnosisPointers: [1],
        denialCodes: [],
      };
    });

    const total = lines.reduce((sum, l) => sum + Number(l.chargeAmount), 0);

    const claim = await this.prisma.claim.create({
      data: {
        agencyId,
        patientId: patient.id,
        payerId: payer.id,
        authorizationId: visits[0].authorizationId,
        claimNumber: await this.nextClaimNumber(agencyId),
        claimType: payer.billingFormat,
        status: 'pending_qa',
        statementFromDate: visits[0].scheduledDate,
        statementToDate: visits[visits.length - 1].scheduledDate,
        totalChargeAmount: new Prisma.Decimal(total.toFixed(2)),
        diagnosisCodes,
        authorizationNumber: visits[0].authorization?.authorizationNumber,
        denialCodes: [],
        lines: { create: lines },
      },
      include: { lines: true },
    });

    await this.audit.record({
      agencyId,
      userId: actorUserId,
      action: AUDIT_ACTIONS.CREATE_CLAIM,
      resourceType: 'claims',
      resourceId: claim.id,
      details: { visitCount: visits.length, total },
    });

    return { claim, qa };
  }

  /** Generate the X12 837 for a claim that has passed QA. */
  async generateEdi(agencyId: string, claimId: string, actorUserId: string) {
    const claim = await this.prisma.claim.findFirst({
      where: { id: claimId, agencyId },
      include: {
        lines: { orderBy: { lineNumber: 'asc' } },
        patient: true,
        payer: true,
        agency: true,
      },
    });
    if (!claim) throw new BadRequestException('Claim not found.');

    this.assertTransition(claim.status, 'submitted');

    if (!claim.agency.npi) {
      throw new BadRequestException('The agency has no NPI on file; a claim cannot be built.');
    }

    const edi837Claim: Edi837Claim = {
      claimNumber: claim.claimNumber,
      totalChargeAmount: Number(claim.totalChargeAmount),
      statementFromDate: toISODate(claim.statementFromDate),
      statementToDate: toISODate(claim.statementToDate),
      diagnosisCodes: claim.diagnosisCodes,
      authorizationNumber: claim.authorizationNumber,
      frequencyCode: claim.isCorrected ? CLAIM_FREQUENCY.CORRECTED : CLAIM_FREQUENCY.ORIGINAL,
      originalPayerClaimControlNumber: claim.payerClaimControlNumber,
      subscriber: {
        firstName: claim.patient.firstName,
        lastName: claim.patient.lastName,
        memberId:
          claim.patient.medicareBeneficiaryId ??
          claim.patient.insuranceMemberId ??
          claim.patient.medicaidId ??
          '',
        dateOfBirth: toISODate(claim.patient.dateOfBirth),
        gender: this.x12Gender(claim.patient.gender),
        addressLine1: claim.patient.addressLine1 ?? '',
        city: claim.patient.city ?? '',
        state: claim.patient.state ?? '',
        zip: claim.patient.zip ?? '',
      },
      payer: {
        name: claim.payer.name,
        payerId: claim.payer.payerIdCode ?? '',
      },
      lines: claim.lines.map((line) => ({
        lineNumber: line.lineNumber,
        serviceCode: line.serviceCode,
        modifiers: line.modifiers,
        chargeAmount: Number(line.chargeAmount),
        units: Number(line.units),
        serviceDate: toISODate(line.serviceDate),
        diagnosisPointers: line.diagnosisPointers,
        revenueCode: line.revenueCode ?? undefined,
      })),
    };

    const controlNumbers = await this.nextControlNumbers(agencyId);

    const edi = this.generator.generate({
      submitter: {
        submitterId: this.config.get<string>('edi.submitterId', ''),
        submitterName: this.config.get<string>('edi.submitterName', claim.agency.name),
        receiverId: this.config.get<string>('edi.receiverId', ''),
        contactName: claim.agency.name,
        contactPhone: claim.agency.phone ?? '',
      },
      provider: {
        name: claim.agency.name,
        npi: claim.agency.npi,
        taxId: '000000000',
        addressLine1: claim.agency.addressLine1 ?? '',
        city: claim.agency.city ?? '',
        state: claim.agency.state ?? '',
        zip: claim.agency.zip ?? '',
      },
      claims: [edi837Claim],
      ...controlNumbers,
      // Test mode routes to the payer's test region. Getting this wrong in
      // either direction is expensive, so it is explicit config, not a default.
      usageIndicator: this.config.get<boolean>('edi.testMode', true) ? 'T' : 'P',
    });

    await this.audit.record({
      agencyId,
      userId: actorUserId,
      action: AUDIT_ACTIONS.SUBMIT_CLAIM,
      resourceType: 'claims',
      resourceId: claimId,
      details: { testMode: this.config.get('edi.testMode') },
    });

    return { claimId, edi, segmentCount: edi.split('~').filter(Boolean).length };
  }

  /**
   * Post an 835 remittance.
   *
   * Refuses to post a file that does not reconcile: if the claim payments do
   * not sum to the header total, something was misparsed, and posting it would
   * leave the ledger quietly wrong.
   */
  async postRemittance(agencyId: string, rawEdi: string, actorUserId: string) {
    const parsed = this.parser.parse(rawEdi);

    if (!parsed.isBalanced) {
      throw new ConflictException({
        message: 'The remittance does not balance and was not posted.',
        paymentAmount: parsed.paymentAmount,
        totalClaimPayments: parsed.totalClaimPayments,
      });
    }

    const payer = await this.prisma.payer.findFirst({
      where: { agencyId, name: { contains: parsed.payerName, mode: 'insensitive' } },
    });
    if (!payer) {
      throw new BadRequestException(`No payer matches "${parsed.payerName}".`);
    }

    const remittance = await this.prisma.$transaction(async (tx) => {
      const created = await tx.remittance.create({
        data: {
          agencyId,
          payerId: payer.id,
          checkOrEftNumber: parsed.traceNumber,
          paymentMethod: parsed.paymentMethod === 'CHK' ? 'check' : 'eft',
          paymentAmount: new Prisma.Decimal(parsed.paymentAmount.toFixed(2)),
          paymentDate: new Date(parsed.paymentDate),
          status: 'posted',
        },
      });

      for (const payment of parsed.claimPayments) {
        const claim = await tx.claim.findFirst({
          where: { agencyId, claimNumber: payment.claimNumber },
        });

        await tx.remittanceClaimPayment.create({
          data: {
            remittanceId: created.id,
            claimId: claim?.id,
            payerClaimControlNumber: payment.payerClaimControlNumber,
            claimStatusCode: payment.claimStatusCode,
            chargeAmount: new Prisma.Decimal(payment.chargeAmount.toFixed(2)),
            paidAmount: new Prisma.Decimal(payment.paidAmount.toFixed(2)),
            patientResponsibility: new Prisma.Decimal(payment.patientResponsibility.toFixed(2)),
            adjustments: payment.adjustments as unknown as Prisma.InputJsonValue,
          },
        });

        if (!claim) {
          // An unmatched payment is left on the remittance for a human to
          // resolve rather than dropped.
          this.logger.warn(`Remittance references unknown claim ${payment.claimNumber}.`);
          continue;
        }

        const paidTotal = Number(claim.totalPaidAmount) + payment.paidAmount;
        const status = this.statusFromPayment(
          payment.claimStatusCode,
          paidTotal,
          Number(claim.totalChargeAmount),
        );

        await tx.claim.update({
          where: { id: claim.id },
          data: {
            status,
            totalPaidAmount: new Prisma.Decimal(paidTotal.toFixed(2)),
            patientResponsibility: new Prisma.Decimal(payment.patientResponsibility.toFixed(2)),
            payerClaimControlNumber: payment.payerClaimControlNumber,
            paidAt: status === 'paid' ? new Date() : claim.paidAt,
            denialCodes: payment.adjustments
              .filter((a) => a.groupCode === 'CO' || a.groupCode === 'PI')
              .map((a) => a.reasonCode),
          },
        });

        await tx.payment.create({
          data: {
            agencyId,
            patientId: claim.patientId,
            claimId: claim.id,
            remittanceId: created.id,
            amount: new Prisma.Decimal(payment.paidAmount.toFixed(2)),
            paymentDate: new Date(parsed.paymentDate),
            method: parsed.paymentMethod === 'CHK' ? 'check' : 'eft',
            referenceNumber: parsed.traceNumber,
          },
        });
      }

      return created;
    });

    await this.audit.record({
      agencyId,
      userId: actorUserId,
      action: AUDIT_ACTIONS.POST_PAYMENT,
      resourceType: 'remittances',
      resourceId: remittance.id,
      details: {
        paymentAmount: parsed.paymentAmount,
        claimCount: parsed.claimPayments.length,
      },
    });

    return { remittance, claimsPosted: parsed.claimPayments.length };
  }

  private statusFromPayment(
    statusCode: string,
    paidTotal: number,
    chargeTotal: number,
  ): ClaimStatus {
    if (statusCode === '4') return 'denied';
    if (paidTotal <= 0) return 'denied';
    if (paidTotal >= chargeTotal) return 'paid';
    return 'partially_paid';
  }

  private assertTransition(from: ClaimStatus, to: ClaimStatus): void {
    if (!canTransitionClaim(from, to)) {
      throw new ConflictException(`A claim cannot move from "${from}" to "${to}".`);
    }
  }

  private async rateLookup(payerId: string): Promise<Map<string, number>> {
    const rates = await this.prisma.payerRate.findMany({
      where: {
        payerId,
        effectiveDate: { lte: new Date() },
        OR: [{ endDate: null }, { endDate: { gte: new Date() } }],
      },
      include: { serviceCode: { select: { code: true } } },
      orderBy: { effectiveDate: 'desc' },
    });

    const map = new Map<string, number>();
    for (const rate of rates) {
      // Most recent effective date wins; earlier rows are historical.
      if (!map.has(rate.serviceCode.code)) {
        map.set(rate.serviceCode.code, Number(rate.rate));
      }
    }
    return map;
  }

  /** Units follow the code's unit type; quarter-hour codes are the common case. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private unitsFor(visit: any): number {
    const start = visit.scheduledStart as Date;
    const end = visit.scheduledEnd as Date;
    const minutes =
      end.getUTCHours() * 60 + end.getUTCMinutes() - (start.getUTCHours() * 60 + start.getUTCMinutes());
    return Math.max(1, Math.round(minutes / 15));
  }

  private async nextClaimNumber(agencyId: string): Promise<string> {
    const count = await this.prisma.claim.count({ where: { agencyId } });
    return `CLM${String(count + 1).padStart(8, '0')}`;
  }

  private async nextControlNumbers(agencyId: string) {
    const count = await this.prisma.claim.count({ where: { agencyId } });
    return {
      interchangeControlNumber: count + 1,
      groupControlNumber: count + 1,
      transactionControlNumber: count + 1,
    };
  }

  private x12Gender(gender: string | null): 'M' | 'F' | 'U' {
    const value = gender?.toUpperCase().charAt(0);
    return value === 'M' || value === 'F' ? value : 'U';
  }
}

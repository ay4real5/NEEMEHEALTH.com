import { Injectable } from '@nestjs/common';
import { daysUntil, type PreBillingCheckResult, type PreBillingIssue } from '@alora/shared';
import { PrismaService } from '../../common/services/prisma.service';

/**
 * Pre-billing QA.
 *
 * Every issue found here is one that would otherwise come back as a denial
 * weeks later, by which point the timely-filing clock has been running and the
 * caregiver has forgotten the visit. Blocking issues stop the claim; warnings
 * are shown to the biller who can proceed.
 *
 * The checks are deliberately ordered by how expensive the mistake is:
 * unsigned documentation and missing EVV are the two that turn into recoupment
 * on a post-payment audit, so they block.
 */
@Injectable()
export class PreBillingService {
  constructor(private readonly prisma: PrismaService) {}

  async checkVisit(agencyId: string, visitId: string): Promise<PreBillingCheckResult> {
    const issues: PreBillingIssue[] = [];

    const visit = await this.prisma.visit.findFirst({
      where: { id: visitId, agencyId },
      include: {
        evvRecord: true,
        notes_: true,
        authorization: { include: { payer: true } },
        patient: {
          select: {
            id: true,
            payerPrimaryId: true,
            insuranceMemberId: true,
            medicareBeneficiaryId: true,
            diagnoses: { select: { icd10Code: true, isPrimary: true } },
            payerPrimary: { select: { requiresEvv: true, requiresAuthorization: true, timelyFilingDays: true, payerType: true } },
            carePlans: {
              where: { status: 'signed' },
              select: { certificationPeriodStart: true, certificationPeriodEnd: true },
            },
          },
        },
        staff: { select: { id: true, discipline: true, credentials: true } },
      },
    });

    if (!visit) {
      return {
        visitId,
        isBillable: false,
        issues: [{ code: 'VISIT_NOT_FOUND', severity: 'blocking', message: 'Visit not found.' }],
      };
    }

    if (visit.status !== 'completed') {
      issues.push({
        code: 'VISIT_NOT_COMPLETED',
        severity: 'blocking',
        message: `Visit status is "${visit.status}"; only completed visits can be billed.`,
        visitId,
      });
    }

    this.checkEvv(visit, issues);
    this.checkDocumentation(visit, issues);
    this.checkCoding(visit, issues);
    this.checkAuthorization(visit, issues);
    this.checkCarePlan(visit, issues);
    this.checkTimelyFiling(visit, issues);
    this.checkCredentials(visit, issues);

    return {
      visitId,
      isBillable: !issues.some((i) => i.severity === 'blocking'),
      issues,
    };
  }

  async checkBatch(agencyId: string, visitIds: string[]): Promise<PreBillingCheckResult[]> {
    return Promise.all(visitIds.map((id) => this.checkVisit(agencyId, id)));
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private checkEvv(visit: any, issues: PreBillingIssue[]): void {
    const requiresEvv = visit.patient?.payerPrimary?.requiresEvv ?? false;
    const record = visit.evvRecord;

    if (!record) {
      issues.push({
        code: 'EVV_MISSING',
        // Where the payer mandates EVV, a claim without it is not merely
        // denied - billing it is a false claim exposure.
        severity: requiresEvv ? 'blocking' : 'warning',
        message: requiresEvv
          ? 'This payer mandates EVV and no EVV record exists for this visit.'
          : 'No EVV record exists for this visit.',
        visitId: visit.id,
      });
      return;
    }

    if (!record.clockInTime || !record.clockOutTime) {
      issues.push({
        code: 'EVV_INCOMPLETE',
        severity: 'blocking',
        message: 'The EVV record is missing a clock-in or clock-out time.',
        visitId: visit.id,
      });
    }

    if (record.status === 'exception') {
      issues.push({
        code: 'EVV_EXCEPTION_UNRESOLVED',
        severity: requiresEvv ? 'blocking' : 'warning',
        message: `EVV exception has not been resolved: ${record.exceptionReason ?? record.exceptionCodes.join(', ')}.`,
        visitId: visit.id,
      });
    }

    if (requiresEvv && record.aggregatorStatus === 'rejected') {
      issues.push({
        code: 'EVV_AGGREGATOR_REJECTED',
        severity: 'blocking',
        message: `The state aggregator rejected this EVV record: ${record.aggregatorErrorMessage ?? 'no reason given'}.`,
        visitId: visit.id,
      });
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private checkDocumentation(visit: any, issues: PreBillingIssue[]): void {
    const notes = visit.notes_ ?? [];

    if (notes.length === 0) {
      issues.push({
        code: 'NOTE_MISSING',
        severity: 'blocking',
        message: 'No visit note has been documented.',
        visitId: visit.id,
      });
      return;
    }

    // An unsigned note is the single most common recoupment finding: the
    // service is undocumented until a clinician attests to it.
    const unsigned = notes.filter(
      (n: { status: string; signedAt: Date | null }) => !n.signedAt || n.status === 'draft',
    );
    if (unsigned.length > 0) {
      issues.push({
        code: 'NOTE_UNSIGNED',
        severity: 'blocking',
        message: `${unsigned.length} visit note(s) have not been signed.`,
        visitId: visit.id,
      });
    }

    const pendingQa = notes.filter((n: { status: string }) => n.status === 'qa_review');
    if (pendingQa.length > 0) {
      issues.push({
        code: 'NOTE_PENDING_QA',
        severity: 'warning',
        message: `${pendingQa.length} visit note(s) are still in QA review.`,
        visitId: visit.id,
      });
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private checkCoding(visit: any, issues: PreBillingIssue[]): void {
    if (!visit.serviceCode) {
      issues.push({
        code: 'SERVICE_CODE_MISSING',
        severity: 'blocking',
        message: 'No service code (HCPCS) is set on this visit.',
        visitId: visit.id,
        field: 'serviceCode',
      });
    }

    const diagnoses = visit.patient?.diagnoses ?? [];
    if (diagnoses.length === 0) {
      issues.push({
        code: 'DIAGNOSIS_MISSING',
        severity: 'blocking',
        message: 'The patient has no diagnosis codes; a claim cannot be built without one.',
        visitId: visit.id,
      });
    } else if (!diagnoses.some((d: { isPrimary: boolean }) => d.isPrimary)) {
      issues.push({
        code: 'PRIMARY_DIAGNOSIS_MISSING',
        severity: 'warning',
        message: 'No diagnosis is marked primary; the first will be used as principal.',
        visitId: visit.id,
      });
    }

    if (!visit.patient?.payerPrimaryId) {
      issues.push({
        code: 'PAYER_MISSING',
        severity: 'blocking',
        message: 'The patient has no primary payer assigned.',
        visitId: visit.id,
      });
    }

    const payerType = visit.patient?.payerPrimary?.payerType;
    if (payerType === 'medicare' && !visit.patient?.medicareBeneficiaryId) {
      issues.push({
        code: 'MBI_MISSING',
        severity: 'blocking',
        message: 'A Medicare Beneficiary Identifier is required to bill Medicare.',
        visitId: visit.id,
        field: 'medicareBeneficiaryId',
      });
    } else if (payerType !== 'private_pay' && !visit.patient?.insuranceMemberId) {
      issues.push({
        code: 'MEMBER_ID_MISSING',
        severity: 'blocking',
        message: 'The patient has no insurance member id.',
        visitId: visit.id,
        field: 'insuranceMemberId',
      });
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private checkAuthorization(visit: any, issues: PreBillingIssue[]): void {
    const requiresAuth = visit.patient?.payerPrimary?.requiresAuthorization ?? false;
    if (!requiresAuth) return;

    if (!visit.authorizationId || !visit.authorization) {
      issues.push({
        code: 'AUTHORIZATION_MISSING',
        severity: 'blocking',
        message: 'This payer requires prior authorization and none is linked to the visit.',
        visitId: visit.id,
      });
      return;
    }

    const auth = visit.authorization;
    if (visit.scheduledDate < auth.startDate || visit.scheduledDate > auth.endDate) {
      issues.push({
        code: 'AUTHORIZATION_DATE_MISMATCH',
        severity: 'blocking',
        message: 'The visit date falls outside the linked authorization period.',
        visitId: visit.id,
      });
    }

    if (auth.authorizedVisits !== null && auth.usedVisits > auth.authorizedVisits) {
      issues.push({
        code: 'AUTHORIZATION_EXCEEDED',
        severity: 'blocking',
        message: `Authorized visits (${auth.authorizedVisits}) have been exceeded.`,
        visitId: visit.id,
      });
    }
  }

  /**
   * Medicare will not pay for a visit delivered outside a signed
   * certification period - the plan of care is what makes it a covered
   * service in the first place.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private checkCarePlan(visit: any, issues: PreBillingIssue[]): void {
    const payerType = visit.patient?.payerPrimary?.payerType;
    if (payerType !== 'medicare' && payerType !== 'medicaid') return;

    const plans = visit.patient?.carePlans ?? [];
    const covered = plans.some(
      (p: { certificationPeriodStart: Date; certificationPeriodEnd: Date }) =>
        visit.scheduledDate >= p.certificationPeriodStart &&
        visit.scheduledDate <= p.certificationPeriodEnd,
    );

    if (!covered) {
      issues.push({
        code: 'CARE_PLAN_NOT_COVERING',
        severity: 'blocking',
        message: 'No signed care plan covers this visit date.',
        visitId: visit.id,
      });
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private checkTimelyFiling(visit: any, issues: PreBillingIssue[]): void {
    const filingDays = visit.patient?.payerPrimary?.timelyFilingDays;
    if (!filingDays) return;

    const serviceDate = visit.scheduledDate.toISOString().slice(0, 10);
    const daysSinceService = -daysUntil(serviceDate);
    const daysRemaining = filingDays - daysSinceService;

    if (daysRemaining <= 0) {
      issues.push({
        code: 'TIMELY_FILING_EXPIRED',
        severity: 'blocking',
        message: `The ${filingDays}-day timely filing window closed ${Math.abs(daysRemaining)} day(s) ago.`,
        visitId: visit.id,
      });
    } else if (daysRemaining <= 30) {
      issues.push({
        code: 'TIMELY_FILING_CLOSING',
        severity: 'warning',
        message: `Only ${daysRemaining} day(s) remain in the timely filing window.`,
        visitId: visit.id,
      });
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private checkCredentials(visit: any, issues: PreBillingIssue[]): void {
    const staff = visit.staff;
    if (!staff) {
      issues.push({
        code: 'STAFF_MISSING',
        severity: 'blocking',
        message: 'No staff member is assigned to this visit.',
        visitId: visit.id,
      });
      return;
    }

    // The check is against the service date, not today: a licence that has
    // since expired does not invalidate a visit delivered while it was valid.
    const expiredOnServiceDate = (staff.credentials ?? []).filter(
      (c: { credentialType: string; expiryDate: Date | null }) =>
        c.credentialType === 'license' && c.expiryDate && c.expiryDate < visit.scheduledDate,
    );

    if (expiredOnServiceDate.length > 0) {
      issues.push({
        code: 'CREDENTIAL_EXPIRED_ON_SERVICE_DATE',
        severity: 'blocking',
        message: 'The assigned clinician held an expired licence on the date of service.',
        visitId: visit.id,
      });
    }
  }
}

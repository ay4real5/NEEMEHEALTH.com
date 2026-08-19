import { Injectable, Logger } from '@nestjs/common';
import {
  component,
  detectDelimiters,
  element,
  parseAmount,
  parseX12,
  splitLoops,
  type X12Segment,
} from '@alora/shared';

export interface Parsed835Adjustment {
  /** CAS01: CO contractual, PR patient responsibility, OA other, PI payer, CR correction. */
  groupCode: string;
  /** CAS02: claim adjustment reason code. */
  reasonCode: string;
  amount: number;
  quantity?: number;
}

export interface Parsed835ServiceLine {
  serviceCode: string;
  modifiers: string[];
  chargeAmount: number;
  paidAmount: number;
  units: number;
  serviceDate?: string;
  adjustments: Parsed835Adjustment[];
  /** REF*6R - the line item control number we sent on the 837. */
  lineControlNumber?: string;
}

export interface Parsed835ClaimPayment {
  /** CLP01 - our claim number, echoed back. */
  claimNumber: string;
  /** CLP02 - claim status code. 1 processed as primary, 4 denied, 22 reversal. */
  claimStatusCode: string;
  chargeAmount: number;
  paidAmount: number;
  patientResponsibility: number;
  /** CLP07 - the payer's own control number, needed to correct or void. */
  payerClaimControlNumber: string;
  patientLastName?: string;
  patientFirstName?: string;
  adjustments: Parsed835Adjustment[];
  lines: Parsed835ServiceLine[];
}

export interface Parsed835 {
  /** BPR02 - total of the cheque or EFT. */
  paymentAmount: number;
  /** BPR04 - CHK, ACH, NON. */
  paymentMethod: string;
  paymentDate: string;
  /** TRN02 - the cheque or EFT trace number. */
  traceNumber: string;
  payerName: string;
  payerId?: string;
  payeeName: string;
  payeeNpi?: string;
  claimPayments: Parsed835ClaimPayment[];
  /** Sum of every claim's paid amount, for reconciliation against BPR02. */
  totalClaimPayments: number;
  /** True when the claim payments do not add up to the remittance total. */
  isBalanced: boolean;
}

/**
 * ANSI X12N 835 (005010X221A1) electronic remittance advice parser.
 *
 * What matters when posting an 835:
 *  - The header BPR02 is the money that actually moved. The claim payments
 *    must reconcile against it; if they do not, something was misparsed and
 *    posting it would corrupt the ledger. `isBalanced` surfaces that rather
 *    than letting it through silently.
 *  - CAS segments are where a denial actually lives. A claim can show as
 *    "processed" with a zero payment and the whole story in CAS - so the
 *    adjustment group and reason codes are always captured.
 *  - A reversal (CLP02 = 22) arrives as a negative payment against a claim
 *    already posted. It is parsed like any other claim; the posting logic
 *    decides what to do with the sign.
 */
@Injectable()
export class Edi835Parser {
  private readonly logger = new Logger(Edi835Parser.name);
  /** Tolerance when reconciling claim payments against the header total. */
  private static readonly BALANCE_TOLERANCE = 0.01;

  parse(raw: string): Parsed835 {
    const delimiters = detectDelimiters(raw);
    const segments = parseX12(raw, delimiters);

    const bpr = segments.find((s) => s.id === 'BPR');
    if (!bpr) {
      throw new Error('Not a valid 835: no BPR segment found.');
    }

    const trn = segments.find((s) => s.id === 'TRN');
    const { payerName, payerId, payeeName, payeeNpi } = this.parseParties(segments);

    const claimPayments = splitLoops(
      // Everything from the first CLP onward belongs to claim loops.
      segments.slice(segments.findIndex((s) => s.id === 'CLP')),
      'CLP',
    )
      .filter((loop) => loop[0]?.id === 'CLP')
      .map((loop) => this.parseClaimLoop(loop, delimiters));

    const paymentAmount = parseAmount(element(bpr, 2));
    const totalClaimPayments = claimPayments.reduce((sum, c) => sum + c.paidAmount, 0);

    const isBalanced =
      Math.abs(paymentAmount - totalClaimPayments) <= Edi835Parser.BALANCE_TOLERANCE;

    if (!isBalanced) {
      this.logger.warn(
        `835 does not balance: BPR total ${paymentAmount.toFixed(2)} vs claim payments ${totalClaimPayments.toFixed(2)}.`,
      );
    }

    return {
      paymentAmount,
      paymentMethod: element(bpr, 4),
      paymentDate: this.parseX12Date(element(bpr, 16)),
      traceNumber: trn ? element(trn, 2) : '',
      payerName,
      payerId,
      payeeName,
      payeeNpi,
      claimPayments,
      totalClaimPayments,
      isBalanced,
    };
  }

  private parseParties(segments: X12Segment[]) {
    // N1*PR is the payer, N1*PE the payee. Both appear in the 1000 loops.
    const payer = segments.find((s) => s.id === 'N1' && element(s, 1) === 'PR');
    const payee = segments.find((s) => s.id === 'N1' && element(s, 1) === 'PE');

    return {
      payerName: payer ? element(payer, 2) : '',
      payerId: payer ? element(payer, 4) || undefined : undefined,
      payeeName: payee ? element(payee, 2) : '',
      payeeNpi: payee && element(payee, 3) === 'XX' ? element(payee, 4) : undefined,
    };
  }

  private parseClaimLoop(loop: X12Segment[], delimiters: ReturnType<typeof detectDelimiters>) {
    const clp = loop[0];

    const claim: Parsed835ClaimPayment = {
      claimNumber: element(clp, 1),
      claimStatusCode: element(clp, 2),
      chargeAmount: parseAmount(element(clp, 3)),
      paidAmount: parseAmount(element(clp, 4)),
      patientResponsibility: parseAmount(element(clp, 5)),
      payerClaimControlNumber: element(clp, 7),
      adjustments: [],
      lines: [],
    };

    // The patient name sits in an NM1*QC before any service line.
    const firstSvcIndex = loop.findIndex((s) => s.id === 'SVC');
    const claimLevel = firstSvcIndex === -1 ? loop : loop.slice(0, firstSvcIndex);

    const patient = claimLevel.find((s) => s.id === 'NM1' && element(s, 1) === 'QC');
    if (patient) {
      claim.patientLastName = element(patient, 3);
      claim.patientFirstName = element(patient, 4);
    }

    // Claim-level CAS segments explain adjustments not tied to one line.
    for (const cas of claimLevel.filter((s) => s.id === 'CAS')) {
      claim.adjustments.push(...this.parseCas(cas));
    }

    if (firstSvcIndex !== -1) {
      for (const serviceLoop of splitLoops(loop.slice(firstSvcIndex), 'SVC')) {
        claim.lines.push(this.parseServiceLoop(serviceLoop, delimiters));
      }
    }

    return claim;
  }

  private parseServiceLoop(
    loop: X12Segment[],
    delimiters: ReturnType<typeof detectDelimiters>,
  ): Parsed835ServiceLine {
    const svc = loop[0];

    // SVC01 is a composite: qualifier, procedure code, then modifiers.
    const procedureCode = component(svc, 1, 2, delimiters);
    const modifiers = [3, 4, 5, 6]
      .map((i) => component(svc, 1, i, delimiters))
      .filter(Boolean);

    const line: Parsed835ServiceLine = {
      serviceCode: procedureCode,
      modifiers,
      chargeAmount: parseAmount(element(svc, 2)),
      paidAmount: parseAmount(element(svc, 3)),
      units: Number(element(svc, 5) || '1'),
      adjustments: [],
    };

    for (const segment of loop.slice(1)) {
      if (segment.id === 'CAS') {
        line.adjustments.push(...this.parseCas(segment));
      } else if (segment.id === 'DTM' && element(segment, 1) === '472') {
        line.serviceDate = this.parseX12Date(element(segment, 2));
      } else if (segment.id === 'REF' && element(segment, 1) === '6R') {
        line.lineControlNumber = element(segment, 2);
      }
    }

    return line;
  }

  /**
   * A CAS segment repeats in groups of three (reason, amount, quantity) up to
   * six times after the group code, so one segment can carry six adjustments.
   */
  private parseCas(segment: X12Segment): Parsed835Adjustment[] {
    const groupCode = element(segment, 1);
    const adjustments: Parsed835Adjustment[] = [];

    for (let i = 2; i <= 17; i += 3) {
      const reasonCode = element(segment, i);
      if (!reasonCode) continue;

      const quantityRaw = element(segment, i + 2);
      adjustments.push({
        groupCode,
        reasonCode,
        amount: parseAmount(element(segment, i + 1)),
        quantity: quantityRaw ? Number(quantityRaw) : undefined,
      });
    }

    return adjustments;
  }

  /** X12 `CCYYMMDD` to ISO `YYYY-MM-DD`. */
  private parseX12Date(value: string): string {
    if (!/^\d{8}$/.test(value)) return '';
    return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
  }
}

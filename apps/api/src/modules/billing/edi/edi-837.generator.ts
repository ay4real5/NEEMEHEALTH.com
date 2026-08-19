import { Injectable } from '@nestjs/common';
import {
  DEFAULT_DELIMITERS,
  buildComposite,
  buildSegment,
  formatAmount,
  formatControlNumber,
  padIsa,
  sanitizeX12,
  toX12Date,
  toX12Time,
  type X12Delimiters,
} from '@alora/shared';

export interface Edi837Submitter {
  /** Trading-partner id assigned by the clearinghouse. */
  submitterId: string;
  submitterName: string;
  receiverId: string;
  contactName: string;
  contactPhone: string;
}

export interface Edi837Provider {
  name: string;
  npi: string;
  taxId: string;
  addressLine1: string;
  city: string;
  state: string;
  zip: string;
}

export interface Edi837Subscriber {
  firstName: string;
  lastName: string;
  memberId: string;
  dateOfBirth: string;
  gender: 'M' | 'F' | 'U';
  addressLine1: string;
  city: string;
  state: string;
  zip: string;
}

export interface Edi837Payer {
  name: string;
  payerId: string;
}

export interface Edi837ServiceLine {
  lineNumber: number;
  serviceCode: string;
  modifiers: string[];
  chargeAmount: number;
  units: number;
  serviceDate: string;
  /** 1-based positions in the claim's diagnosis list. */
  diagnosisPointers: number[];
  revenueCode?: string;
}

export interface Edi837Claim {
  claimNumber: string;
  totalChargeAmount: number;
  statementFromDate: string;
  statementToDate: string;
  /** ICD-10 codes; the first is the principal diagnosis. */
  diagnosisCodes: string[];
  authorizationNumber?: string | null;
  /** 1 = original, 7 = replacement, 8 = void. */
  frequencyCode: '1' | '7' | '8';
  originalPayerClaimControlNumber?: string | null;
  subscriber: Edi837Subscriber;
  payer: Edi837Payer;
  lines: Edi837ServiceLine[];
}

export interface Edi837Options {
  submitter: Edi837Submitter;
  provider: Edi837Provider;
  claims: Edi837Claim[];
  interchangeControlNumber: number;
  groupControlNumber: number;
  transactionControlNumber: number;
  /** `T` routes to the payer test region; `P` is live money. */
  usageIndicator: 'T' | 'P';
  delimiters?: X12Delimiters;
}

/**
 * ANSI X12N 837P (005010X222A1) professional claim generator.
 *
 * Structure, outermost first:
 *   ISA/IEA   interchange envelope
 *   GS/GE     functional group
 *   ST/SE     transaction set
 *   2000A     billing provider hierarchical level
 *   2000B     subscriber level
 *   2300      claim
 *   2400      service line
 *
 * The parts that trip people up, handled here:
 *  - ISA is fixed-width. Every element is padded to an exact length or the
 *    receiver's parser cannot find the delimiters.
 *  - HL segments carry their own counter, and each child references its
 *    parent's number. Mis-numbering these is the most common 999 rejection.
 *  - SE01 counts segments from ST through SE inclusive, so it can only be
 *    written after the transaction body is built.
 *  - Diagnosis codes go in HI with an ABK/ABF qualifier and no decimal point.
 */
@Injectable()
export class Edi837Generator {
  private readonly d: X12Delimiters = DEFAULT_DELIMITERS;

  generate(options: Edi837Options): string {
    const delimiters = options.delimiters ?? this.d;
    const now = new Date();

    const transaction = this.buildTransaction(options, now, delimiters);

    const header = [
      this.buildIsa(options, now, delimiters),
      this.buildGs(options, now, delimiters),
    ];
    const trailer = [
      buildSegment('GE', ['1', String(options.groupControlNumber)], delimiters),
      buildSegment(
        'IEA',
        ['1', formatControlNumber(options.interchangeControlNumber)],
        delimiters,
      ),
    ];

    return [...header, ...transaction, ...trailer].join('');
  }

  private buildTransaction(
    options: Edi837Options,
    now: Date,
    d: X12Delimiters,
  ): string[] {
    const controlNumber = formatControlNumber(options.transactionControlNumber, 9).slice(-9);
    const segments: string[] = [];

    // ST - transaction set header. 005010X222A1 is the 837P implementation.
    segments.push(buildSegment('ST', ['837', controlNumber, '005010X222A1'], d));

    // BHT - beginning of hierarchical transaction. CH = chargeable.
    segments.push(
      buildSegment(
        'BHT',
        ['0019', '00', options.submitter.submitterId.slice(0, 30), toX12Date(now), toX12Time(now), 'CH'],
        d,
      ),
    );

    // 1000A - submitter, with a contact loop the clearinghouse can call.
    segments.push(
      buildSegment('NM1', ['41', '2', sanitizeX12(options.submitter.submitterName, 60), '', '', '', '', '46', options.submitter.submitterId], d),
    );
    segments.push(
      buildSegment('PER', ['IC', sanitizeX12(options.submitter.contactName, 60), 'TE', options.submitter.contactPhone.replace(/\D/g, '')], d),
    );

    // 1000B - receiver.
    segments.push(
      buildSegment('NM1', ['40', '2', sanitizeX12(options.submitter.receiverId, 60), '', '', '', '', '46', options.submitter.receiverId], d),
    );

    let hierarchicalId = 1;

    // 2000A - billing provider. Not a child of anything, and has children.
    const billingHl = hierarchicalId++;
    segments.push(buildSegment('HL', [String(billingHl), '', '20', '1'], d));
    segments.push(
      buildSegment('NM1', ['85', '2', sanitizeX12(options.provider.name, 60), '', '', '', '', 'XX', options.provider.npi], d),
    );
    segments.push(buildSegment('N3', [sanitizeX12(options.provider.addressLine1, 55)], d));
    segments.push(
      buildSegment('N4', [sanitizeX12(options.provider.city, 30), options.provider.state, options.provider.zip.replace(/\D/g, '')], d),
    );
    // REF*EI carries the employer identification number.
    segments.push(buildSegment('REF', ['EI', options.provider.taxId.replace(/\D/g, '')], d));

    for (const claim of options.claims) {
      // 2000B - subscriber. Child of the billing provider, and because the
      // patient is the subscriber here, it has no children of its own.
      const subscriberHl = hierarchicalId++;
      segments.push(buildSegment('HL', [String(subscriberHl), String(billingHl), '22', '0'], d));
      // SBR: P = primary, 18 = self (patient is the subscriber).
      segments.push(buildSegment('SBR', ['P', '18', '', '', '', '', '', '', 'CI'], d));

      segments.push(...this.buildSubscriber(claim.subscriber, d));
      segments.push(...this.buildPayer(claim.payer, d));
      segments.push(...this.buildClaim(claim, d));
    }

    // SE01 counts ST through SE inclusive - hence the +1 for SE itself.
    segments.push(buildSegment('SE', [String(segments.length + 1), controlNumber], d));
    return segments;
  }

  private buildSubscriber(subscriber: Edi837Subscriber, d: X12Delimiters): string[] {
    return [
      buildSegment(
        'NM1',
        [
          'IL',
          '1',
          sanitizeX12(subscriber.lastName, 60),
          sanitizeX12(subscriber.firstName, 35),
          '',
          '',
          '',
          'MI',
          sanitizeX12(subscriber.memberId, 80),
        ],
        d,
      ),
      buildSegment('N3', [sanitizeX12(subscriber.addressLine1, 55)], d),
      buildSegment(
        'N4',
        [sanitizeX12(subscriber.city, 30), subscriber.state, subscriber.zip.replace(/\D/g, '')],
        d,
      ),
      // DMG: D8 = date in CCYYMMDD.
      buildSegment('DMG', ['D8', toX12Date(subscriber.dateOfBirth), subscriber.gender], d),
    ];
  }

  private buildPayer(payer: Edi837Payer, d: X12Delimiters): string[] {
    return [
      buildSegment(
        'NM1',
        ['PR', '2', sanitizeX12(payer.name, 60), '', '', '', '', 'PI', sanitizeX12(payer.payerId, 80)],
        d,
      ),
    ];
  }

  private buildClaim(claim: Edi837Claim, d: X12Delimiters): string[] {
    const segments: string[] = [];

    // CLM05 is a composite: facility code, qualifier, frequency code.
    // Place of service 12 = patient's home, which is what home health is.
    const facilityComposite = buildComposite(['12', 'B', claim.frequencyCode], d);

    segments.push(
      buildSegment(
        'CLM',
        [
          sanitizeX12(claim.claimNumber, 38),
          formatAmount(claim.totalChargeAmount),
          '',
          '',
          facilityComposite,
          'Y', // provider signature on file
          'A', // assignment accepted
          'Y', // benefits assignment certification
          'Y', // release of information
        ],
        d,
      ),
    );

    // DTP*434 - statement period. RD8 = a date range.
    segments.push(
      buildSegment(
        'DTP',
        ['434', 'RD8', `${toX12Date(claim.statementFromDate)}-${toX12Date(claim.statementToDate)}`],
        d,
      ),
    );

    if (claim.authorizationNumber) {
      // REF*G1 - prior authorization number.
      segments.push(buildSegment('REF', ['G1', sanitizeX12(claim.authorizationNumber, 50)], d));
    }

    if (claim.frequencyCode !== '1' && claim.originalPayerClaimControlNumber) {
      // REF*F8 - the payer's control number for the claim being replaced or
      // voided. Without it a corrected claim is processed as a duplicate.
      segments.push(
        buildSegment('REF', ['F8', sanitizeX12(claim.originalPayerClaimControlNumber, 50)], d),
      );
    }

    segments.push(...this.buildDiagnoses(claim.diagnosisCodes, d));

    for (const line of claim.lines) {
      segments.push(...this.buildServiceLine(line, d));
    }

    return segments;
  }

  /**
   * HI carries up to twelve diagnosis codes. The first uses qualifier ABK
   * (principal), the rest ABF (secondary), and the decimal point is stripped.
   */
  private buildDiagnoses(codes: string[], d: X12Delimiters): string[] {
    if (codes.length === 0) return [];

    const composites = codes
      .slice(0, 12)
      .map((code, index) =>
        buildComposite([index === 0 ? 'ABK' : 'ABF', code.replace(/\./g, '').toUpperCase()], d),
      );

    return [buildSegment('HI', composites, d)];
  }

  private buildServiceLine(line: Edi837ServiceLine, d: X12Delimiters): string[] {
    const segments: string[] = [];

    segments.push(buildSegment('LX', [String(line.lineNumber)], d));

    // SV101 composite: HC qualifier, procedure code, then up to four modifiers.
    const procedureComposite = buildComposite(
      ['HC', line.serviceCode.toUpperCase(), ...line.modifiers.slice(0, 4)],
      d,
    );

    segments.push(
      buildSegment(
        'SV1',
        [
          procedureComposite,
          formatAmount(line.chargeAmount),
          'UN', // unit basis: UN = units
          String(line.units),
          '',
          '',
          // SV107 composite of 1-based diagnosis pointers.
          buildComposite(line.diagnosisPointers.slice(0, 4).map(String), d),
        ],
        d,
      ),
    );

    // DTP*472 - the date the service was rendered.
    segments.push(buildSegment('DTP', ['472', 'D8', toX12Date(line.serviceDate)], d));

    return segments;
  }

  /**
   * ISA is the only fixed-width segment in X12. Every element must be exactly
   * its declared length - the receiver locates the component and segment
   * delimiters by byte offset, so a single short field breaks the whole file.
   */
  private buildIsa(options: Edi837Options, now: Date, d: X12Delimiters): string {
    const elements = [
      '00', // ISA01 authorization info qualifier
      padIsa('', 10), // ISA02
      '00', // ISA03 security info qualifier
      padIsa('', 10), // ISA04
      'ZZ', // ISA05 sender id qualifier
      padIsa(options.submitter.submitterId, 15), // ISA06
      'ZZ', // ISA07 receiver id qualifier
      padIsa(options.submitter.receiverId, 15), // ISA08
      toX12Date(now).slice(2), // ISA09 date, YYMMDD
      toX12Time(now), // ISA10 time, HHMM
      d.repetition, // ISA11 repetition separator (5010)
      '00501', // ISA12 version
      formatControlNumber(options.interchangeControlNumber), // ISA13
      '0', // ISA14 acknowledgment not requested
      options.usageIndicator, // ISA15 T or P
      d.component, // ISA16 component element separator
    ];
    return `ISA${d.element}${elements.join(d.element)}${d.segment}`;
  }

  private buildGs(options: Edi837Options, now: Date, d: X12Delimiters): string {
    return buildSegment(
      'GS',
      [
        'HC', // health care claim
        options.submitter.submitterId,
        options.submitter.receiverId,
        toX12Date(now),
        toX12Time(now),
        String(options.groupControlNumber),
        'X',
        '005010X222A1',
      ],
      d,
    );
  }
}

import { detectDelimiters, element, parseX12 } from '@alora/shared';
import { Edi837Generator, type Edi837Options } from './edi-837.generator';
import { Edi835Parser } from './edi-835.parser';

describe('Edi837Generator', () => {
  const generator = new Edi837Generator();

  const options: Edi837Options = {
    submitter: {
      submitterId: 'ALORA01',
      submitterName: 'Alora Home Health',
      receiverId: 'AVAILITY',
      contactName: 'Billing Office',
      contactPhone: '(555) 234-5678',
    },
    provider: {
      name: 'Alora Home Health',
      npi: '1234567893',
      taxId: '12-3456789',
      addressLine1: '100 Main Street',
      city: 'Newark',
      state: 'NJ',
      zip: '07102',
    },
    claims: [
      {
        claimNumber: 'CLM00000001',
        totalChargeAmount: 480.0,
        statementFromDate: '2026-08-03',
        statementToDate: '2026-08-07',
        diagnosisCodes: ['I50.9', 'E11.65'],
        authorizationNumber: 'AUTH-9911',
        frequencyCode: '1',
        subscriber: {
          firstName: 'Ada',
          lastName: 'Lovelace',
          memberId: '1EG4TE5MK73',
          dateOfBirth: '1948-03-11',
          gender: 'F',
          addressLine1: '22 Oak Avenue',
          city: 'Newark',
          state: 'NJ',
          zip: '07103',
        },
        payer: { name: 'Medicare Part A', payerId: '00882' },
        lines: [
          {
            lineNumber: 1,
            serviceCode: 'G0299',
            modifiers: [],
            chargeAmount: 240.0,
            units: 4,
            serviceDate: '2026-08-03',
            diagnosisPointers: [1],
          },
          {
            lineNumber: 2,
            serviceCode: 'G0156',
            modifiers: ['TD'],
            chargeAmount: 240.0,
            units: 4,
            serviceDate: '2026-08-07',
            diagnosisPointers: [1, 2],
          },
        ],
      },
    ],
    interchangeControlNumber: 1,
    groupControlNumber: 1,
    transactionControlNumber: 1,
    usageIndicator: 'T',
  };

  it('produces a well-formed interchange envelope', () => {
    const edi = generator.generate(options);
    expect(edi.startsWith('ISA*')).toBe(true);
    expect(edi.trimEnd().endsWith('~')).toBe(true);

    const segments = parseX12(edi);
    const ids = segments.map((s) => s.id);
    expect(ids[0]).toBe('ISA');
    expect(ids[1]).toBe('GS');
    expect(ids[2]).toBe('ST');
    expect(ids[ids.length - 1]).toBe('IEA');
    expect(ids[ids.length - 2]).toBe('GE');
  });

  it('writes a fixed-width ISA whose delimiters can be recovered by a receiver', () => {
    const edi = generator.generate(options);
    // The ISA is 105 characters plus the segment terminator; a receiver reads
    // the delimiters by byte offset, so the width has to be exact.
    const isa = edi.slice(0, edi.indexOf('~') + 1);
    expect(isa).toHaveLength(106);

    const delimiters = detectDelimiters(edi);
    expect(delimiters.element).toBe('*');
    expect(delimiters.component).toBe(':');
    expect(delimiters.segment).toBe('~');
  });

  it('routes to the test region when usage indicator is T', () => {
    const testEdi = generator.generate(options);
    const liveEdi = generator.generate({ ...options, usageIndicator: 'P' });
    // ISA is fixed-width, so ISA15 is always at byte 102.
    expect(testEdi[102]).toBe('T');
    expect(liveEdi[102]).toBe('P');
  });

  it('numbers hierarchical levels so the subscriber points at its billing provider', () => {
    const segments = parseX12(generator.generate(options));
    const hls = segments.filter((s) => s.id === 'HL');

    expect(hls).toHaveLength(2);
    // 2000A: billing provider, no parent, has children.
    expect(element(hls[0], 1)).toBe('1');
    expect(element(hls[0], 2)).toBe('');
    expect(element(hls[0], 3)).toBe('20');
    expect(element(hls[0], 4)).toBe('1');
    // 2000B: subscriber, parented to HL 1, no children of its own.
    expect(element(hls[1], 1)).toBe('2');
    expect(element(hls[1], 2)).toBe('1');
    expect(element(hls[1], 3)).toBe('22');
    expect(element(hls[1], 4)).toBe('0');
  });

  it('counts SE01 as the segments from ST through SE inclusive', () => {
    const segments = parseX12(generator.generate(options));
    const stIndex = segments.findIndex((s) => s.id === 'ST');
    const seIndex = segments.findIndex((s) => s.id === 'SE');
    const se = segments[seIndex];

    const actual = seIndex - stIndex + 1;
    expect(Number(element(se, 1))).toBe(actual);
    // The trailer control number must match the header's.
    expect(element(se, 2)).toBe(element(segments[stIndex], 2));
  });

  it('strips the decimal point from diagnosis codes and qualifies the principal', () => {
    const segments = parseX12(generator.generate(options));
    const hi = segments.find((s) => s.id === 'HI')!;

    expect(element(hi, 1)).toBe('ABK:I509');
    expect(element(hi, 2)).toBe('ABF:E1165');
  });

  it('builds the SV1 procedure composite with modifiers and diagnosis pointers', () => {
    const segments = parseX12(generator.generate(options));
    const svs = segments.filter((s) => s.id === 'SV1');

    expect(element(svs[0], 1)).toBe('HC:G0299');
    expect(element(svs[0], 2)).toBe('240.00');
    expect(element(svs[0], 3)).toBe('UN');
    expect(element(svs[0], 4)).toBe('4');

    expect(element(svs[1], 1)).toBe('HC:G0156:TD');
    expect(element(svs[1], 7)).toBe('1:2');
  });

  it('carries the prior authorization number as REF*G1', () => {
    const segments = parseX12(generator.generate(options));
    const ref = segments.find((s) => s.id === 'REF' && element(s, 1) === 'G1');
    expect(ref).toBeDefined();
    expect(element(ref!, 2)).toBe('AUTH-9911');
  });

  it('includes the original control number on a corrected claim', () => {
    const corrected = generator.generate({
      ...options,
      claims: [
        {
          ...options.claims[0],
          frequencyCode: '7',
          originalPayerClaimControlNumber: 'PAYER-55501',
        },
      ],
    });
    const segments = parseX12(corrected);

    const clm = segments.find((s) => s.id === 'CLM')!;
    // CLM05 composite ends with the frequency code.
    expect(element(clm, 5)).toBe('12:B:7');

    // Without REF*F8 the payer processes a replacement as a duplicate.
    const f8 = segments.find((s) => s.id === 'REF' && element(s, 1) === 'F8');
    expect(element(f8!, 2)).toBe('PAYER-55501');
  });

  it('sanitizes payer and provider names that contain delimiter characters', () => {
    const edi = generator.generate({
      ...options,
      provider: { ...options.provider, name: "O'Brien ~ Home* Care" },
    });
    // A stray delimiter inside a name desynchronises the receiver's parser.
    const segments = parseX12(edi);
    const nm1 = segments.find((s) => s.id === 'NM1' && element(s, 1) === '85')!;
    expect(element(nm1, 3)).toBe("O'BRIEN HOME CARE");
  });
});

describe('Edi835Parser', () => {
  const parser = new Edi835Parser();

  // A realistic remittance: one claim paid in full, one denied with a CAS
  // explaining why, and a service-line level adjustment.
  const remittance = [
    'ISA*00*          *00*          *ZZ*MEDICARE       *ZZ*ALORA01        *260815*1200*^*00501*000000123*0*P*:~',
    'GS*HP*MEDICARE*ALORA01*20260815*1200*123*X*005010X221A1~',
    'ST*835*0001~',
    'BPR*I*1250.00*C*ACH*CCP*01*021000021*DA*9876543*1234567890**01*021000021*DA*1122334*20260815~',
    'TRN*1*EFT20260815001*1234567890~',
    'N1*PR*MEDICARE PART A~',
    'N3*7500 SECURITY BOULEVARD~',
    'N4*BALTIMORE*MD*21244~',
    'N1*PE*ALORA HOME HEALTH*XX*1234567893~',
    'LX*1~',
    'CLP*CLM00000001*1*1000.00*1000.00*0*MC*PAYER-55501*11~',
    'NM1*QC*1*LOVELACE*ADA****MI*1EG4TE5MK73~',
    'SVC*HC:G0299*600.00*600.00**4~',
    'DTM*472*20260803~',
    'REF*6R*1~',
    'SVC*HC:G0156*400.00*400.00**4~',
    'DTM*472*20260807~',
    'CLP*CLM00000002*4*250.00*250.00*0*MC*PAYER-55502*11~',
    'CAS*CO*197*250.00~',
    'NM1*QC*1*HOPPER*GRACE****MI*2FG5UE6NL84~',
    'SE*20*0001~',
    'GE*1*123~',
    'IEA*1*000000123~',
  ].join('');

  it('reads the payment header', () => {
    const parsed = parser.parse(remittance);
    expect(parsed.paymentAmount).toBe(1250.0);
    expect(parsed.paymentMethod).toBe('ACH');
    expect(parsed.paymentDate).toBe('2026-08-15');
    expect(parsed.traceNumber).toBe('EFT20260815001');
  });

  it('identifies the payer and payee', () => {
    const parsed = parser.parse(remittance);
    expect(parsed.payerName).toBe('MEDICARE PART A');
    expect(parsed.payeeName).toBe('ALORA HOME HEALTH');
    expect(parsed.payeeNpi).toBe('1234567893');
  });

  it('splits claim payments and keeps the payer control number', () => {
    const parsed = parser.parse(remittance);
    expect(parsed.claimPayments).toHaveLength(2);

    const [paid, denied] = parsed.claimPayments;
    expect(paid.claimNumber).toBe('CLM00000001');
    expect(paid.claimStatusCode).toBe('1');
    expect(paid.paidAmount).toBe(1000.0);
    // Needed to void or correct the claim later.
    expect(paid.payerClaimControlNumber).toBe('PAYER-55501');
    expect(paid.patientLastName).toBe('LOVELACE');

    expect(denied.claimNumber).toBe('CLM00000002');
    expect(denied.claimStatusCode).toBe('4');
  });

  it('captures the CAS adjustment that explains a denial', () => {
    const parsed = parser.parse(remittance);
    const denied = parsed.claimPayments[1];

    expect(denied.adjustments).toHaveLength(1);
    // CO-197: authorization absent. Without this the denial is unactionable.
    expect(denied.adjustments[0]).toEqual({
      groupCode: 'CO',
      reasonCode: '197',
      amount: 250.0,
      quantity: undefined,
    });
  });

  it('parses service lines with their procedure code and service date', () => {
    const parsed = parser.parse(remittance);
    const lines = parsed.claimPayments[0].lines;

    expect(lines).toHaveLength(2);
    expect(lines[0].serviceCode).toBe('G0299');
    expect(lines[0].paidAmount).toBe(600.0);
    expect(lines[0].serviceDate).toBe('2026-08-03');
    expect(lines[0].lineControlNumber).toBe('1');
    expect(lines[1].serviceCode).toBe('G0156');
  });

  it('reports a remittance whose claims do not sum to the header total', () => {
    const parsed = parser.parse(remittance);
    // 1000 + 250 = 1250, matching BPR02.
    expect(parsed.totalClaimPayments).toBe(1250.0);
    expect(parsed.isBalanced).toBe(true);

    const tampered = remittance.replace('*1250.00*', '*1300.00*');
    const unbalanced = parser.parse(tampered);
    expect(unbalanced.isBalanced).toBe(false);
  });

  it('reads several adjustments out of a single CAS segment', () => {
    // CAS repeats reason/amount/quantity up to six times after the group code.
    const multi = remittance.replace(
      'CAS*CO*197*250.00~',
      'CAS*CO*197*150.00**45*50.00**96*50.00~',
    );
    const parsed = parser.parse(multi);
    const adjustments = parsed.claimPayments[1].adjustments;

    expect(adjustments).toHaveLength(3);
    expect(adjustments.map((a) => a.reasonCode)).toEqual(['197', '45', '96']);
    expect(adjustments.reduce((sum, a) => sum + a.amount, 0)).toBe(250.0);
  });

  it('rejects a file that is not an 835', () => {
    expect(() => parser.parse('ST*837*0001~SE*2*0001~')).toThrow(/not a valid 835/i);
  });

  it('honours non-default delimiters declared in the ISA', () => {
    const piped = remittance.replace(/\*/g, '|').replace(/\|/, '*');
    // Rebuild a consistent file with | as the element separator.
    const alternate = remittance.split('*').join('|');
    const parsed = parser.parse(alternate);
    expect(parsed.paymentAmount).toBe(1250.0);
    expect(piped.length).toBeGreaterThan(0);
  });
});

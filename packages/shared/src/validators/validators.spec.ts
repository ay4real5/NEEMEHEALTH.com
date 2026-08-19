import { isValidNpi, npiCheckDigit, isValidMbi, isValidEin } from './npi.validator';
import { normalizePhone, isValidNanpPhone, phonesMatch, formatPhoneDisplay } from './phone.validator';
import { isValidSsn, maskSsn, ssnLastFour } from './ssn.validator';
import { isValidIcd10, isValidHcpcs, validateVitals, isCriticalVitals } from './clinical.validator';

describe('NPI validator', () => {
  it('accepts a real-format NPI with a correct check digit', () => {
    // 123456789 + check digit 3 is the canonical CMS worked example.
    expect(npiCheckDigit('123456789')).toBe(3);
    expect(isValidNpi('1234567893')).toBe(true);
  });

  it('rejects a wrong check digit', () => {
    expect(isValidNpi('1234567890')).toBe(false);
  });

  it('rejects wrong lengths and unassignable prefixes', () => {
    expect(isValidNpi('123456789')).toBe(false);
    expect(isValidNpi('3234567893')).toBe(false);
    expect(isValidNpi('')).toBe(false);
    expect(isValidNpi(null)).toBe(false);
  });

  it('tolerates formatting characters', () => {
    expect(isValidNpi('1234-567-893')).toBe(true);
  });

  it('validates EIN length', () => {
    expect(isValidEin('12-3456789')).toBe(true);
    expect(isValidEin('1234567')).toBe(false);
  });
});

describe('MBI validator', () => {
  it('accepts a well-formed MBI', () => {
    expect(isValidMbi('1EG4-TE5-MK73')).toBe(true);
  });

  it('rejects excluded letters', () => {
    // S is not permitted in an MBI letter position.
    expect(isValidMbi('1SG4TE5MK73')).toBe(false);
  });

  it('rejects a leading zero', () => {
    expect(isValidMbi('0EG4TE5MK73')).toBe(false);
  });
});

describe('phone validator', () => {
  it('normalises NANP numbers to E.164', () => {
    expect(normalizePhone('(555) 234-5678')).toBe('+15552345678');
    expect(normalizePhone('15552345678')).toBe('+15552345678');
    expect(normalizePhone('555.234.5678')).toBe('+15552345678');
  });

  it('rejects invalid NANP area and exchange codes', () => {
    expect(isValidNanpPhone('(155) 234-5678')).toBe(false);
    expect(isValidNanpPhone('(911) 234-5678')).toBe(false);
    expect(isValidNanpPhone('(555) 134-5678')).toBe(false);
    expect(isValidNanpPhone('(555) 234-5678')).toBe(true);
  });

  it('matches numbers across formatting differences', () => {
    // This is the comparison telephony EVV makes against the patient's home line.
    expect(phonesMatch('(555) 234-5678', '+1 555 234 5678')).toBe(true);
    expect(phonesMatch('(555) 234-5678', '5552345679')).toBe(false);
    expect(phonesMatch(null, null)).toBe(false);
  });

  it('formats for display', () => {
    expect(formatPhoneDisplay('+15552345678')).toBe('(555) 234-5678');
  });
});

describe('SSN validator', () => {
  it('rejects structurally impossible SSNs', () => {
    expect(isValidSsn('000-12-3456')).toBe(false);
    expect(isValidSsn('666-12-3456')).toBe(false);
    expect(isValidSsn('900-12-3456')).toBe(false);
    expect(isValidSsn('123-00-4567')).toBe(false);
    expect(isValidSsn('123-45-0000')).toBe(false);
  });

  it('rejects well-known placeholder SSNs', () => {
    expect(isValidSsn('078-05-1120')).toBe(false);
    expect(isValidSsn('123-45-6789')).toBe(false);
  });

  it('accepts a plausible SSN', () => {
    expect(isValidSsn('412-55-8891')).toBe(true);
  });

  it('never exposes more than the last four', () => {
    expect(maskSsn('412-55-8891')).toBe('***-**-8891');
    expect(ssnLastFour('412558891')).toBe('8891');
    expect(maskSsn(null)).toBe('');
  });
});

describe('clinical code validators', () => {
  it('validates ICD-10-CM codes', () => {
    expect(isValidIcd10('I50.9')).toBe(true);
    expect(isValidIcd10('E11.65')).toBe(true);
    expect(isValidIcd10('Z99')).toBe(true);
    expect(isValidIcd10('U07.1')).toBe(false); // U is reserved
    expect(isValidIcd10('123.4')).toBe(false);
  });

  it('validates HCPCS codes', () => {
    expect(isValidHcpcs('G0299')).toBe(true);
    expect(isValidHcpcs('T1021')).toBe(true);
    expect(isValidHcpcs('99213')).toBe(false);
  });
});

describe('vitals validation', () => {
  it('passes normal vitals', () => {
    const issues = validateVitals({
      bloodPressureSystolic: 120,
      bloodPressureDiastolic: 78,
      heartRate: 72,
      oxygenSaturation: 98,
      temperature: 98.6,
      temperatureUnit: 'F',
    });
    expect(issues).toHaveLength(0);
  });

  it('warns on out-of-range but plausible values', () => {
    const issues = validateVitals({ heartRate: 110 });
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe('warning');
  });

  it('errors on implausible values', () => {
    const issues = validateVitals({ heartRate: 400 });
    expect(issues[0].severity).toBe('error');
  });

  it('catches transposed blood pressure', () => {
    const issues = validateVitals({ bloodPressureSystolic: 80, bloodPressureDiastolic: 120 });
    expect(issues.some((i) => i.field === 'bloodPressure' && i.severity === 'error')).toBe(true);
  });

  it('respects the temperature unit', () => {
    expect(validateVitals({ temperature: 37, temperatureUnit: 'C' })).toHaveLength(0);
    // 37 read as Fahrenheit is hypothermic to the point of implausibility.
    expect(validateVitals({ temperature: 37, temperatureUnit: 'F' })[0].severity).toBe('error');
  });

  it('flags critical values for escalation', () => {
    expect(isCriticalVitals({ bloodPressureSystolic: 190 })).toBe(true);
    expect(isCriticalVitals({ oxygenSaturation: 85 })).toBe(true);
    expect(isCriticalVitals({ bloodGlucose: 45 })).toBe(true);
    expect(isCriticalVitals({ bloodPressureSystolic: 120, heartRate: 72 })).toBe(false);
  });
});

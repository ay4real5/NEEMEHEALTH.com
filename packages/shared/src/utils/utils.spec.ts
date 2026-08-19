import {
  calculateAge,
  certificationPeriodEnd,
  combineDateAndTime,
  daysUntil,
  eachDayInRange,
  minutesToTime,
  timeRangesOverlap,
  timeToMinutes,
  toISODateInTimezone,
  toX12Date,
} from './date.utils';
import { checkGeofence, distanceMeters, estimateTravelMinutes, isValidCoordinate } from './geo.utils';
import {
  blindIndex,
  decryptField,
  encryptField,
  isEncryptedField,
  redactSensitive,
  safeCompare,
} from './encryption.utils';
import { buildSegment, detectDelimiters, element, parseX12, sanitizeX12, splitLoops } from './edi.utils';

describe('date utils', () => {
  it('converts times to minutes and back', () => {
    expect(timeToMinutes('09:30')).toBe(570);
    expect(minutesToTime(570)).toBe('09:30');
    expect(minutesToTime(1500)).toBe('01:00'); // wraps past midnight
  });

  it('treats touching time ranges as non-overlapping', () => {
    // A 09:00-10:00 visit followed by 10:00-11:00 is a legal back-to-back.
    expect(timeRangesOverlap('09:00', '10:00', '10:00', '11:00')).toBe(false);
    expect(timeRangesOverlap('09:00', '10:00', '09:59', '11:00')).toBe(true);
  });

  it('resolves a wall-clock time in an agency timezone to a UTC instant', () => {
    // 09:00 in New York on a summer date is 13:00 UTC (EDT, UTC-4).
    const instant = combineDateAndTime('2026-07-15', '09:00', 'America/New_York');
    expect(instant.toISOString()).toBe('2026-07-15T13:00:00.000Z');
    // In winter it is 14:00 UTC (EST, UTC-5) - the offset must be DST-aware.
    const winter = combineDateAndTime('2026-01-15', '09:00', 'America/New_York');
    expect(winter.toISOString()).toBe('2026-01-15T14:00:00.000Z');
  });

  it('reports the local calendar date, not the UTC one', () => {
    // 02:30 UTC is still the previous evening in New York.
    const instant = new Date('2026-07-16T02:30:00.000Z');
    expect(toISODateInTimezone(instant, 'America/New_York')).toBe('2026-07-15');
  });

  it('computes age at a reference date', () => {
    expect(calculateAge('1950-06-15', new Date('2026-06-14T00:00:00Z'))).toBe(75);
    expect(calculateAge('1950-06-15', new Date('2026-06-15T00:00:00Z'))).toBe(76);
  });

  it('ends a Medicare certification period 59 days after the start', () => {
    expect(certificationPeriodEnd('2026-01-01')).toBe('2026-03-01');
  });

  it('enumerates a date range inclusively', () => {
    expect(eachDayInRange('2026-02-27', '2026-03-01')).toEqual([
      '2026-02-27',
      '2026-02-28',
      '2026-03-01',
    ]);
  });

  it('counts days until a date', () => {
    expect(daysUntil('2026-08-25', new Date('2026-08-19T22:00:00Z'))).toBe(6);
  });

  it('formats X12 dates', () => {
    expect(toX12Date('2026-08-19')).toBe('20260819');
  });
});

describe('geo utils', () => {
  // Two points ~1.32 km apart in Manhattan.
  const a = { latitude: 40.748817, longitude: -73.985428 };
  const b = { latitude: 40.758896, longitude: -73.98513 };

  it('measures great-circle distance', () => {
    expect(distanceMeters(a, a)).toBe(0);
    expect(distanceMeters(a, b)).toBeGreaterThan(1100);
    expect(distanceMeters(a, b)).toBeLessThan(1200);
  });

  it('passes a clock-in inside the geo-fence', () => {
    const result = checkGeofence(a, a, 200);
    expect(result.withinGeofence).toBe(true);
    expect(result.distanceMeters).toBe(0);
  });

  it('fails a clock-in well outside the geo-fence', () => {
    const result = checkGeofence(b, a, 200);
    expect(result.withinGeofence).toBe(false);
    expect(result.distanceMeters).toBeGreaterThan(1000);
  });

  it('credits GPS accuracy so a poor fix at the door still passes', () => {
    const nearby = { latitude: 40.751, longitude: -73.985428 };
    const distance = distanceMeters(nearby, a);
    expect(distance).toBeGreaterThan(200);
    // With a reported accuracy radius covering the gap, this is not an exception.
    expect(checkGeofence(nearby, a, 200, 150).withinGeofence).toBe(true);
    // The raw distance is still reported for the audit trail.
    expect(checkGeofence(nearby, a, 200, 150).distanceMeters).toBe(Math.round(distance));
  });

  it('rejects Null Island and out-of-range coordinates', () => {
    expect(isValidCoordinate({ latitude: 0, longitude: 0 })).toBe(false);
    expect(isValidCoordinate({ latitude: 91, longitude: 0 })).toBe(false);
    expect(isValidCoordinate(null)).toBe(false);
    expect(isValidCoordinate(a)).toBe(true);
  });

  it('estimates travel time between consecutive visits', () => {
    expect(estimateTravelMinutes(a, b)).toBeGreaterThan(0);
    expect(estimateTravelMinutes(a, a)).toBe(0);
  });
});

describe('encryption utils', () => {
  // 32 bytes of zeros, base64 - test key only.
  const key = Buffer.alloc(32, 7).toString('base64');

  it('round-trips a field', () => {
    const ciphertext = encryptField('412558891', key);
    expect(ciphertext).not.toContain('412558891');
    expect(isEncryptedField(ciphertext)).toBe(true);
    expect(decryptField(ciphertext, key)).toBe('412558891');
  });

  it('produces a different ciphertext each time', () => {
    // A fresh IV per encryption - otherwise equal SSNs would be linkable.
    expect(encryptField('same', key)).not.toBe(encryptField('same', key));
  });

  it('fails to decrypt tampered ciphertext', () => {
    const ciphertext = encryptField('sensitive', key);
    const parts = ciphertext.split(':');
    const corrupted = Buffer.from(parts[3], 'base64');
    corrupted[0] ^= 0xff;
    parts[3] = corrupted.toString('base64');
    expect(() => decryptField(parts.join(':'), key)).toThrow();
  });

  it('rejects a wrong-length key', () => {
    expect(() => encryptField('x', Buffer.alloc(16).toString('base64'))).toThrow(/32 bytes/);
  });

  it('builds a stable blind index for exact-match search', () => {
    expect(blindIndex('412558891', key)).toBe(blindIndex('412558891', key));
    expect(blindIndex('412558891', key)).not.toBe(blindIndex('412558892', key));
  });

  it('compares tokens in constant time', () => {
    expect(safeCompare('abc', 'abc')).toBe(true);
    expect(safeCompare('abc', 'abd')).toBe(false);
    expect(safeCompare('abc', 'abcd')).toBe(false);
  });

  it('redacts sensitive keys at any depth', () => {
    const redacted = redactSensitive(
      { email: 'a@b.com', password: 'hunter2', patient: { ssn: '412558891', firstName: 'Ada' } },
      ['password', 'ssn'],
    );
    expect(redacted).toEqual({
      email: 'a@b.com',
      password: '[REDACTED]',
      patient: { ssn: '[REDACTED]', firstName: 'Ada' },
    });
  });
});

describe('EDI utils', () => {
  it('reads delimiters out of the ISA header rather than assuming them', () => {
    const isa = `ISA|00|          |00|          |ZZ|SUBMITTER      |ZZ|RECEIVER       |260819|1200|^|00501|000000001|0|P|>${'~'}`;
    const d = detectDelimiters(isa);
    expect(d.element).toBe('|');
    expect(d.component).toBe('>');
    expect(d.segment).toBe('~');
  });

  it('parses segments into id and elements', () => {
    const segments = parseX12('ST*837*0001*005010X222A1~BHT*0019*00*123*20260819*1200*CH~');
    expect(segments).toHaveLength(2);
    expect(segments[0].id).toBe('ST');
    expect(element(segments[0], 1)).toBe('837');
    expect(element(segments[1], 6)).toBe('CH');
    expect(element(segments[0], 99)).toBe('');
  });

  it('omits trailing empty elements when building a segment', () => {
    expect(buildSegment('NM1', ['85', '2', 'ACME HOME HEALTH', '', '', '', ''])).toBe(
      'NM1*85*2*ACME HOME HEALTH~',
    );
  });

  it('strips characters that would desynchronise the receiver', () => {
    expect(sanitizeX12("O'Brien ~ Home* Care:")).toBe("O'BRIEN HOME CARE");
    expect(sanitizeX12('A very long agency name', 10)).toBe('A VERY LON');
  });

  it('splits repeated loops on their trigger segment', () => {
    const segments = parseX12('HL*1**20*1~NM1*85*2*A~HL*2*1*22*0~NM1*IL*1*B~');
    const loops = splitLoops(segments, 'HL');
    expect(loops).toHaveLength(2);
    expect(loops[0]).toHaveLength(2);
    expect(element(loops[1][1], 3)).toBe('B');
  });
});

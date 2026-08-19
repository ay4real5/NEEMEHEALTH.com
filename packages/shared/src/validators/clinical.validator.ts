import type { VisitVitals } from '../types/schedule.types';

/**
 * ICD-10-CM: one letter, two digits, then an optional dot and up to four
 * alphanumeric characters. Letter U is reserved for special-purpose codes.
 */
export function isValidIcd10(code: string | null | undefined): boolean {
  if (!code) return false;
  return /^[A-TV-Z][0-9][0-9AB](\.[0-9A-TV-Z]{1,4})?$/.test(code.trim().toUpperCase());
}

export function normalizeIcd10(code: string): string {
  return code.trim().toUpperCase().replace(/\s/g, '');
}

/** HCPCS Level II: a letter followed by four digits, e.g. `G0299`. */
export function isValidHcpcs(code: string | null | undefined): boolean {
  if (!code) return false;
  return /^[A-CE-HJ-MP-V][0-9]{4}$/.test(code.trim().toUpperCase());
}

/** CPT: five digits, or four digits plus a category modifier letter. */
export function isValidCpt(code: string | null | undefined): boolean {
  if (!code) return false;
  return /^[0-9]{4}[0-9A-Z]$/.test(code.trim().toUpperCase());
}

/** National Drug Code in any of the three segment layouts. */
export function isValidNdc(code: string | null | undefined): boolean {
  if (!code) return false;
  const v = code.trim();
  return /^\d{4}-\d{4}-\d{2}$/.test(v) || /^\d{5}-\d{3}-\d{2}$/.test(v) || /^\d{5}-\d{4}-\d{1}$/.test(v) || /^\d{11}$/.test(v.replace(/-/g, ''));
}

export interface VitalsRange {
  min: number;
  max: number;
  /** Outside this band the value is implausible and rejected outright. */
  hardMin: number;
  hardMax: number;
  unit: string;
}

/**
 * Clinically plausible bands. The inner range drives an "out of range" flag
 * for the supervisor; the outer range rejects the entry as a typo.
 */
export const VITALS_RANGES: Record<string, VitalsRange> = {
  bloodPressureSystolic: { min: 90, max: 140, hardMin: 40, hardMax: 300, unit: 'mmHg' },
  bloodPressureDiastolic: { min: 60, max: 90, hardMin: 20, hardMax: 200, unit: 'mmHg' },
  heartRate: { min: 60, max: 100, hardMin: 20, hardMax: 250, unit: 'bpm' },
  respiratoryRate: { min: 12, max: 20, hardMin: 4, hardMax: 60, unit: 'breaths/min' },
  temperatureF: { min: 97, max: 99.5, hardMin: 85, hardMax: 110, unit: 'F' },
  temperatureC: { min: 36.1, max: 37.5, hardMin: 29, hardMax: 43, unit: 'C' },
  oxygenSaturation: { min: 95, max: 100, hardMin: 50, hardMax: 100, unit: '%' },
  bloodGlucose: { min: 70, max: 140, hardMin: 10, hardMax: 900, unit: 'mg/dL' },
  painLevel: { min: 0, max: 3, hardMin: 0, hardMax: 10, unit: '0-10' },
  weightLbs: { min: 80, max: 400, hardMin: 20, hardMax: 1000, unit: 'lbs' },
};

export interface VitalsValidationIssue {
  field: string;
  value: number;
  severity: 'error' | 'warning';
  message: string;
}

/**
 * Validate a vitals entry. Hard-range breaches are errors (block the save);
 * normal-range breaches are warnings that surface to the supervisor and, for
 * critical values, raise an alert.
 */
export function validateVitals(vitals: Partial<VisitVitals>): VitalsValidationIssue[] {
  const issues: VitalsValidationIssue[] = [];

  const check = (field: string, value: number | null | undefined, rangeKey: string) => {
    if (value === null || value === undefined) return;
    const range = VITALS_RANGES[rangeKey];
    if (!range) return;
    if (value < range.hardMin || value > range.hardMax) {
      issues.push({
        field,
        value,
        severity: 'error',
        message: `${field} of ${value} ${range.unit} is outside the recordable range (${range.hardMin}-${range.hardMax}).`,
      });
    } else if (value < range.min || value > range.max) {
      issues.push({
        field,
        value,
        severity: 'warning',
        message: `${field} of ${value} ${range.unit} is outside the normal range (${range.min}-${range.max}).`,
      });
    }
  };

  check('bloodPressureSystolic', vitals.bloodPressureSystolic, 'bloodPressureSystolic');
  check('bloodPressureDiastolic', vitals.bloodPressureDiastolic, 'bloodPressureDiastolic');
  check('heartRate', vitals.heartRate, 'heartRate');
  check('respiratoryRate', vitals.respiratoryRate, 'respiratoryRate');
  check('oxygenSaturation', vitals.oxygenSaturation, 'oxygenSaturation');
  check('bloodGlucose', vitals.bloodGlucose, 'bloodGlucose');
  check('painLevel', vitals.painLevel, 'painLevel');

  if (vitals.temperature !== null && vitals.temperature !== undefined) {
    check('temperature', vitals.temperature, vitals.temperatureUnit === 'C' ? 'temperatureC' : 'temperatureF');
  }
  if (vitals.weight !== null && vitals.weight !== undefined && vitals.weightUnit !== 'kg') {
    check('weight', vitals.weight, 'weightLbs');
  }

  // Systolic must exceed diastolic - a transposition is the usual cause.
  if (
    vitals.bloodPressureSystolic != null &&
    vitals.bloodPressureDiastolic != null &&
    vitals.bloodPressureSystolic <= vitals.bloodPressureDiastolic
  ) {
    issues.push({
      field: 'bloodPressure',
      value: vitals.bloodPressureSystolic,
      severity: 'error',
      message: 'Systolic pressure must be greater than diastolic - check for transposed values.',
    });
  }

  return issues;
}

/** Values that should page a supervisor rather than sit in a queue. */
export function isCriticalVitals(vitals: Partial<VisitVitals>): boolean {
  const s = vitals.bloodPressureSystolic;
  const d = vitals.bloodPressureDiastolic;
  const spo2 = vitals.oxygenSaturation;
  const hr = vitals.heartRate;
  const glucose = vitals.bloodGlucose;

  if (s != null && (s >= 180 || s < 90)) return true;
  if (d != null && (d >= 120 || d < 50)) return true;
  if (spo2 != null && spo2 < 88) return true;
  if (hr != null && (hr > 130 || hr < 45)) return true;
  if (glucose != null && (glucose > 400 || glucose < 60)) return true;
  return false;
}

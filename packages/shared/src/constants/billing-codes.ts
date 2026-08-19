import type { Discipline } from '../types/staff.types';
import type { VisitType } from '../types/schedule.types';

/**
 * Common home-health HCPCS codes and revenue codes.
 *
 * These are seed defaults for a new agency. Rates, modifiers, and payer-
 * specific code sets are configured per payer in `payer_rates` - never
 * hardcode a rate here.
 */

export interface HcpcsCode {
  code: string;
  description: string;
  discipline: Discipline | null;
  visitType: VisitType | null;
  unitType: 'visit' | 'hour' | 'quarter_hour' | 'day' | 'episode';
  /** Institutional revenue code used on the 837I / UB-04. */
  revenueCode?: string;
}

export const HOME_HEALTH_HCPCS: HcpcsCode[] = [
  {
    code: 'G0151',
    description: 'Services of a physical therapist in the home health setting',
    discipline: 'PT',
    visitType: 'physical_therapy',
    unitType: 'quarter_hour',
    revenueCode: '0421',
  },
  {
    code: 'G0152',
    description: 'Services of an occupational therapist in the home health setting',
    discipline: 'OT',
    visitType: 'occupational_therapy',
    unitType: 'quarter_hour',
    revenueCode: '0431',
  },
  {
    code: 'G0153',
    description: 'Services of a speech and language pathologist in the home health setting',
    discipline: 'ST',
    visitType: 'speech_therapy',
    unitType: 'quarter_hour',
    revenueCode: '0441',
  },
  {
    code: 'G0155',
    description: 'Services of a clinical social worker in the home health setting',
    discipline: 'MSW',
    visitType: 'medical_social_work',
    unitType: 'quarter_hour',
    revenueCode: '0561',
  },
  {
    code: 'G0156',
    description: 'Services of a home health aide in the home health setting',
    discipline: 'HHA',
    visitType: 'home_health_aide',
    unitType: 'quarter_hour',
    revenueCode: '0571',
  },
  {
    code: 'G0299',
    description: 'Direct skilled nursing services of an RN in the home health setting',
    discipline: 'RN',
    visitType: 'skilled_nursing',
    unitType: 'quarter_hour',
    revenueCode: '0551',
  },
  {
    code: 'G0300',
    description: 'Direct skilled nursing services of an LPN in the home health setting',
    discipline: 'LPN',
    visitType: 'skilled_nursing',
    unitType: 'quarter_hour',
    revenueCode: '0551',
  },
  {
    code: 'T1019',
    description: 'Personal care services, per 15 minutes',
    discipline: 'HHA',
    visitType: 'home_health_aide',
    unitType: 'quarter_hour',
    revenueCode: '0571',
  },
  {
    code: 'T1021',
    description: 'Home health aide or CNA, per visit',
    discipline: 'CNA',
    visitType: 'home_health_aide',
    unitType: 'visit',
    revenueCode: '0571',
  },
  {
    code: 'T1030',
    description: 'Nursing care in the home by a registered nurse, per diem',
    discipline: 'RN',
    visitType: 'skilled_nursing',
    unitType: 'day',
    revenueCode: '0551',
  },
  {
    code: 'T1031',
    description: 'Nursing care in the home by a licensed practical nurse, per diem',
    discipline: 'LPN',
    visitType: 'skilled_nursing',
    unitType: 'day',
    revenueCode: '0551',
  },
  {
    code: 'S9122',
    description: 'Home health aide or certified nurse assistant, per hour',
    discipline: 'HHA',
    visitType: 'home_health_aide',
    unitType: 'hour',
    revenueCode: '0571',
  },
  {
    code: 'S9123',
    description: 'Nursing care in the home, by registered nurse, per hour',
    discipline: 'RN',
    visitType: 'skilled_nursing',
    unitType: 'hour',
    revenueCode: '0551',
  },
  {
    code: 'S9124',
    description: 'Nursing care in the home, by licensed practical nurse, per hour',
    discipline: 'LPN',
    visitType: 'skilled_nursing',
    unitType: 'hour',
    revenueCode: '0551',
  },
];

/** UB-04 revenue codes by discipline. */
export const REVENUE_CODES: Record<Discipline, string> = {
  RN: '0551',
  LPN: '0551',
  PT: '0421',
  OT: '0431',
  ST: '0441',
  MSW: '0561',
  HHA: '0571',
  CNA: '0571',
};

/** Type-of-bill codes for home health on the 837I. */
export const TYPE_OF_BILL = {
  ADMIT_THROUGH_DISCHARGE: '0329',
  INTERIM_FIRST_CLAIM: '0322',
  INTERIM_CONTINUING: '0323',
  INTERIM_LAST_CLAIM: '0324',
  REPLACEMENT_OF_PRIOR: '0327',
  VOID_OR_CANCEL: '0328',
} as const;

/** X12 837 claim frequency codes (CLM05-3). */
export const CLAIM_FREQUENCY = {
  ORIGINAL: '1',
  CORRECTED: '7',
  VOID: '8',
} as const;

/** Adjustment group codes from the 835 CAS segment. */
export const ADJUSTMENT_GROUP_CODES = {
  CO: 'Contractual Obligation',
  PR: 'Patient Responsibility',
  OA: 'Other Adjustment',
  PI: 'Payer Initiated Reduction',
  CR: 'Correction and Reversal',
} as const;

/** The denial reasons an agency actually needs to triage day to day. */
export const COMMON_DENIAL_CODES: Record<string, string> = {
  '1': 'Deductible amount',
  '2': 'Coinsurance amount',
  '3': 'Co-payment amount',
  '4': 'Procedure code inconsistent with the modifier used',
  '16': 'Claim lacks information or has submission/billing error',
  '18': 'Exact duplicate claim or service',
  '22': 'Care may be covered by another payer per coordination of benefits',
  '27': 'Expenses incurred after coverage terminated',
  '29': 'Time limit for filing has expired',
  '50': 'Not deemed a medical necessity by the payer',
  '96': 'Non-covered charge(s)',
  '97': 'Benefit is included in the payment for another service already adjudicated',
  '109': 'Claim not covered by this payer/contractor',
  '197': 'Precertification/authorization/notification absent',
  '198': 'Precertification/authorization exceeded',
  B7: 'Provider was not certified/eligible to be paid for this procedure on this date',
};

/** Visit type to the discipline that normally performs it. */
export const VISIT_TYPE_DISCIPLINES: Record<VisitType, Discipline[]> = {
  skilled_nursing: ['RN', 'LPN'],
  physical_therapy: ['PT'],
  occupational_therapy: ['OT'],
  speech_therapy: ['ST'],
  home_health_aide: ['HHA', 'CNA'],
  medical_social_work: ['MSW'],
  evaluation: ['RN', 'PT', 'OT', 'ST'],
  supervisory: ['RN'],
};

import type { Address, GeoPoint, ISODate, ISODateTime, Timestamped, UUID } from './common.types';
import type { Discipline } from './staff.types';

export type PatientStatus = 'active' | 'on_hold' | 'discharged' | 'deceased' | 'pending_admission';

export interface Patient extends Timestamped {
  id: UUID;
  agencyId: UUID;
  mrn?: string | null;
  firstName: string;
  lastName: string;
  dateOfBirth: ISODate;
  gender?: string | null;
  phoneHome?: string | null;
  phoneCell?: string | null;
  email?: string | null;
  address: Address;
  /** Geocoded home location — the anchor for EVV geo-fence checks. */
  location?: GeoPoint | null;
  geoFenceRadiusMeters: number;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  emergencyContactRelation?: string | null;
  primaryPhysicianId?: UUID | null;
  primaryDiagnosisCode?: string | null;
  admissionDate?: ISODate | null;
  dischargeDate?: ISODate | null;
  status: PatientStatus;
  payerPrimaryId?: UUID | null;
  payerSecondaryId?: UUID | null;
  insuranceMemberId?: string | null;
  medicareBeneficiaryId?: string | null;
  medicaidId?: string | null;
  portalUserId?: UUID | null;
}

export interface Physician extends Timestamped {
  id: UUID;
  agencyId: UUID;
  npi?: string | null;
  firstName: string;
  lastName: string;
  phone?: string | null;
  fax?: string | null;
  email?: string | null;
  practiceName?: string | null;
  address?: Address | null;
  isActive: boolean;
}

export interface PatientDiagnosis {
  id: UUID;
  patientId: UUID;
  icd10Code: string;
  description?: string | null;
  isPrimary: boolean;
  sequenceOrder: number;
  onsetDate?: ISODate | null;
  resolvedDate?: ISODate | null;
}

export type CarePlanStatus = 'draft' | 'active' | 'pending_signature' | 'signed' | 'expired';

export interface CarePlanGoal {
  id: string;
  description: string;
  discipline: Discipline;
  targetDate?: ISODate | null;
  measurableOutcome: string;
  status: 'not_started' | 'in_progress' | 'met' | 'not_met' | 'discontinued';
}

export interface CarePlanIntervention {
  id: string;
  description: string;
  discipline: Discipline;
  frequency: string;
  relatedGoalIds: string[];
}

/** CMS-485 "Home Health Certification and Plan of Care" equivalent. */
export interface CarePlan extends Timestamped {
  id: UUID;
  patientId: UUID;
  physicianId?: UUID | null;
  certificationPeriodStart: ISODate;
  certificationPeriodEnd: ISODate;
  status: CarePlanStatus;
  goals: CarePlanGoal[];
  interventions: CarePlanIntervention[];
  disciplinesRequired: Discipline[];
  /** e.g. `{ "SN": "2x/week x 4 weeks", "PT": "3x/week x 2 weeks" }`. */
  visitFrequency: Record<string, string>;
  physicianSignatureDate?: ISODate | null;
  signedBy?: UUID | null;
  version: number;
}

export type AssessmentType =
  | 'oasis_start'
  | 'oasis_resumption'
  | 'oasis_recert'
  | 'oasis_transfer'
  | 'oasis_discharge'
  | 'braden'
  | 'fall_risk'
  | 'pain'
  | 'nutritional'
  | 'cognitive'
  | 'custom';

export type AssessmentStatus = 'draft' | 'completed' | 'qa_review' | 'approved' | 'rejected';

export interface Assessment extends Timestamped {
  id: UUID;
  patientId: UUID;
  visitId?: UUID | null;
  assessorId: UUID;
  type: AssessmentType;
  status: AssessmentStatus;
  /** Item-keyed responses, e.g. OASIS `M1830`. Shape varies by `type`. */
  data: Record<string, unknown>;
  score?: number | null;
  qaReviewedBy?: UUID | null;
  qaReviewedAt?: ISODateTime | null;
  qaNotes?: string | null;
  completedAt?: ISODateTime | null;
}

export interface Medication extends Timestamped {
  id: UUID;
  patientId: UUID;
  drugName: string;
  ndcCode?: string | null;
  dosage?: string | null;
  frequency?: string | null;
  route?: string | null;
  prescribingPhysicianId?: UUID | null;
  startDate?: ISODate | null;
  endDate?: ISODate | null;
  isActive: boolean;
  notes?: string | null;
}

export type PhysicianOrderType = 'medication' | 'therapy' | 'lab' | 'supply' | 'diet' | 'other';
export type PhysicianOrderStatus = 'pending' | 'sent' | 'signed' | 'declined' | 'expired';

export interface PhysicianOrder extends Timestamped {
  id: UUID;
  patientId: UUID;
  physicianId?: UUID | null;
  orderType: PhysicianOrderType;
  description: string;
  status: PhysicianOrderStatus;
  orderedDate: ISODate;
  signedDate?: ISODate | null;
  effectiveDate?: ISODate | null;
  expiryDate?: ISODate | null;
}

export interface PatientAllergy {
  id: UUID;
  patientId: UUID;
  allergen: string;
  reaction?: string | null;
  severity?: 'mild' | 'moderate' | 'severe' | null;
}

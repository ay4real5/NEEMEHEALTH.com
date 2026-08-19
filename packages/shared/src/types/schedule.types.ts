import type { ISODate, ISODateTime, TimeOfDay, Timestamped, UUID } from './common.types';
import type { Discipline } from './staff.types';

export type VisitType =
  | 'skilled_nursing'
  | 'physical_therapy'
  | 'occupational_therapy'
  | 'speech_therapy'
  | 'home_health_aide'
  | 'medical_social_work'
  | 'evaluation'
  | 'supervisory';

export type VisitStatus =
  | 'scheduled'
  | 'in_progress'
  | 'completed'
  | 'missed'
  | 'cancelled'
  | 'rescheduled';

export type VisitPriority = 'low' | 'normal' | 'high' | 'urgent';

export interface Visit extends Timestamped {
  id: UUID;
  agencyId: UUID;
  patientId: UUID;
  staffId?: UUID | null;
  authorizationId?: UUID | null;
  visitType: VisitType;
  serviceCode?: string | null;
  status: VisitStatus;
  scheduledDate: ISODate;
  scheduledStart: TimeOfDay;
  scheduledEnd: TimeOfDay;
  actualStart?: ISODateTime | null;
  actualEnd?: ISODateTime | null;
  isRecurring: boolean;
  recurrenceRuleId?: UUID | null;
  notes?: string | null;
  cancelReason?: string | null;
  missedReason?: string | null;
  priority: VisitPriority;
  createdBy?: UUID | null;
}

export interface VisitNote extends Timestamped {
  id: UUID;
  visitId: UUID;
  staffId: UUID;
  noteType: 'progress_note' | 'skilled_nursing' | 'therapy' | 'hha_activity' | 'coordination';
  subjective?: string | null;
  objective?: string | null;
  assessment?: string | null;
  plan?: string | null;
  narrative?: string | null;
  formData?: Record<string, unknown> | null;
  status: 'draft' | 'completed' | 'qa_review' | 'approved' | 'addendum';
  signedAt?: ISODateTime | null;
  signedBy?: UUID | null;
}

export interface VisitVitals {
  id: UUID;
  visitId: UUID;
  bloodPressureSystolic?: number | null;
  bloodPressureDiastolic?: number | null;
  heartRate?: number | null;
  respiratoryRate?: number | null;
  temperature?: number | null;
  temperatureUnit: 'F' | 'C';
  oxygenSaturation?: number | null;
  weight?: number | null;
  weightUnit: 'lbs' | 'kg';
  /** 0-10 numeric rating scale. */
  painLevel?: number | null;
  bloodGlucose?: number | null;
  notes?: string | null;
  recordedAt: ISODateTime;
}

export interface VisitTask {
  id: UUID;
  visitId: UUID;
  taskName: string;
  description?: string | null;
  isCompleted: boolean;
  completedAt?: ISODateTime | null;
  sortOrder: number;
}

export type RecurrenceFrequency = 'daily' | 'weekly' | 'biweekly' | 'monthly';

export interface RecurrenceRule extends Timestamped {
  id: UUID;
  agencyId: UUID;
  patientId: UUID;
  staffId?: UUID | null;
  visitType: VisitType;
  serviceCode?: string | null;
  frequency: RecurrenceFrequency;
  /** 0 = Sunday ... 6 = Saturday. */
  daysOfWeek: number[];
  startTime: TimeOfDay;
  endTime: TimeOfDay;
  startDate: ISODate;
  endDate?: ISODate | null;
  maxOccurrences?: number | null;
  isActive: boolean;
}

export type OpenShiftStatus = 'open' | 'claimed' | 'assigned' | 'expired' | 'cancelled';

export interface OpenShift extends Timestamped {
  id: UUID;
  agencyId: UUID;
  visitId?: UUID | null;
  patientId: UUID;
  visitType: VisitType;
  requiredDiscipline: Discipline;
  requiredSkills: string[];
  scheduledDate: ISODate;
  startTime: TimeOfDay;
  endTime: TimeOfDay;
  status: OpenShiftStatus;
  claimedBy?: UUID | null;
  claimedAt?: ISODateTime | null;
  assignedBy?: UUID | null;
  broadcastAt?: ISODateTime | null;
  expiresAt?: ISODateTime | null;
}

export type ConflictType =
  | 'double_booked'
  | 'outside_availability'
  | 'time_off'
  | 'travel_time'
  | 'credential_expired'
  | 'discipline_mismatch'
  | 'missing_skill'
  | 'outside_service_area'
  | 'authorization_exhausted'
  | 'authorization_expired'
  | 'overtime_threshold'
  | 'max_patients_exceeded';

export type ConflictSeverity = 'blocking' | 'warning';

export interface ScheduleConflict {
  type: ConflictType;
  severity: ConflictSeverity;
  message: string;
  /** Visit / credential / authorization the conflict points at. */
  relatedId?: UUID;
  metadata?: Record<string, unknown>;
}

export interface ConflictCheckResult {
  hasBlockingConflicts: boolean;
  conflicts: ScheduleConflict[];
}

export interface Authorization extends Timestamped {
  id: UUID;
  patientId: UUID;
  payerId: UUID;
  authorizationNumber?: string | null;
  serviceCode?: string | null;
  startDate: ISODate;
  endDate: ISODate;
  authorizedVisits?: number | null;
  usedVisits: number;
  authorizedHours?: number | null;
  usedHours: number;
  status: 'active' | 'exhausted' | 'expired' | 'pending';
}

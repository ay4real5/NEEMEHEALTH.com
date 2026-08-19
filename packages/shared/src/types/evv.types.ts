import type { GeoPoint, ISODate, ISODateTime, Timestamped, UUID } from './common.types';

export type EvvMethod = 'gps' | 'telephony' | 'manual' | 'fvv';

export type EvvStatus = 'pending' | 'verified' | 'flagged' | 'exception' | 'exported' | 'rejected';

export type EvvExceptionCode =
  | 'outside_geofence'
  | 'missing_clock_out'
  | 'missing_clock_in'
  | 'manual_entry'
  | 'duration_mismatch'
  | 'late_arrival'
  | 'early_departure'
  | 'no_signature'
  | 'unknown_phone_number'
  | 'gps_unavailable';

/**
 * One EVV record per visit. Carries the six data elements the 21st Century
 * Cures Act section 12006 requires: service type, patient, caregiver, date,
 * time in/out, and location.
 */
export interface EvvRecord extends Timestamped {
  id: UUID;
  visitId: UUID;
  agencyId: UUID;
  staffId: UUID;
  patientId: UUID;

  serviceType: string;
  serviceDate: ISODate;

  clockInTime?: ISODateTime | null;
  clockOutTime?: ISODateTime | null;
  clockInMethod: EvvMethod;
  clockOutMethod?: EvvMethod | null;

  clockInLocation?: GeoPoint | null;
  clockOutLocation?: GeoPoint | null;
  clockInPhoneNumber?: string | null;
  clockOutPhoneNumber?: string | null;
  clockInAddress?: string | null;
  clockOutAddress?: string | null;

  clockInWithinGeofence?: boolean | null;
  clockOutWithinGeofence?: boolean | null;
  clockInDistanceMeters?: number | null;
  clockOutDistanceMeters?: number | null;

  patientSignatureUrl?: string | null;
  caregiverSignatureUrl?: string | null;

  status: EvvStatus;
  exceptionCodes: EvvExceptionCode[];
  exceptionReason?: string | null;
  verifiedBy?: UUID | null;
  verifiedAt?: ISODateTime | null;

  /** State aggregator hand-off (Sandata / HHAeXchange / Tellus). */
  aggregatorSubmittedAt?: ISODateTime | null;
  aggregatorStatus?: 'pending' | 'accepted' | 'rejected' | null;
  aggregatorTransactionId?: string | null;
  aggregatorErrorMessage?: string | null;

  /** Derived: clock-out minus clock-in, in minutes. */
  totalMinutes?: number | null;
}

export interface ClockInRequest {
  visitId: UUID;
  method: EvvMethod;
  location?: GeoPoint;
  /** Metres of GPS uncertainty reported by the device. */
  accuracyMeters?: number;
  phoneNumber?: string;
  /** Client-generated id so an offline replay cannot double-clock. */
  idempotencyKey: string;
  capturedAt: ISODateTime;
}

export interface ClockOutRequest extends ClockInRequest {
  patientSignatureBase64?: string;
  caregiverSignatureBase64?: string;
  tasksCompleted?: UUID[];
}

export interface GeofenceResult {
  withinGeofence: boolean;
  distanceMeters: number;
  radiusMeters: number;
}

/** Row in the supervisor live-monitor board. */
export interface LiveVisitStatus {
  visitId: UUID;
  patientId: UUID;
  patientName: string;
  staffId?: UUID | null;
  staffName?: string | null;
  scheduledStart: ISODateTime;
  scheduledEnd: ISODateTime;
  actualStart?: ISODateTime | null;
  state: 'upcoming' | 'in_progress' | 'late' | 'no_show' | 'completed' | 'overdue_clock_out';
  minutesLate?: number;
  lastKnownLocation?: GeoPoint | null;
  withinGeofence?: boolean | null;
}

export interface EvvComplianceStats {
  totalVisits: number;
  evvCaptured: number;
  compliancePercentage: number;
  gpsCaptured: number;
  telephonyCaptured: number;
  manualEntries: number;
  exceptions: number;
  pendingAggregatorSubmission: number;
}

/** Per-state EVV mandate configuration, keyed by USPS state code. */
export interface EvvStateConfig {
  state: string;
  aggregator: 'sandata' | 'hhaexchange' | 'tellus' | 'carebridge' | 'netsmart' | 'open_model';
  model: 'state_mandated' | 'state_choice' | 'open_vendor';
  requiresPatientSignature: boolean;
  allowsManualEntry: boolean;
  /** Hours after service date within which the record must be transmitted. */
  submissionWindowHours: number;
  requiredFields: string[];
}

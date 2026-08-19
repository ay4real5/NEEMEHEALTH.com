import type { DateRange, ISODateTime, UUID } from './common.types';

export type ReportType =
  | 'census'
  | 'financial'
  | 'ar_aging'
  | 'visit_utilization'
  | 'evv_compliance'
  | 'staff_productivity'
  | 'credential_expiry'
  | 'authorization_utilization'
  | 'missed_visits'
  | 'clinical_outcomes'
  | 'audit_trail';

export type ReportFormat = 'json' | 'csv' | 'xlsx' | 'pdf';

export interface ReportRequest {
  type: ReportType;
  format: ReportFormat;
  dateRange: DateRange;
  filters?: {
    patientIds?: UUID[];
    staffIds?: UUID[];
    payerIds?: UUID[];
    disciplines?: string[];
    visitTypes?: string[];
  };
  groupBy?: string;
}

export type ReportJobStatus = 'queued' | 'running' | 'completed' | 'failed';

export interface ReportJob {
  id: UUID;
  agencyId: UUID;
  requestedBy: UUID;
  type: ReportType;
  format: ReportFormat;
  status: ReportJobStatus;
  /** 0-100. */
  progress: number;
  resultUrl?: string | null;
  rowCount?: number | null;
  errorMessage?: string | null;
  requestedAt: ISODateTime;
  completedAt?: ISODateTime | null;
  /** Signed result URLs expire - PHI must not sit on a permanent link. */
  expiresAt?: ISODateTime | null;
}

/** Headline tiles on the admin dashboard home. */
export interface DashboardMetrics {
  activePatients: number;
  admissionsThisMonth: number;
  dischargesThisMonth: number;
  visitsToday: number;
  visitsCompletedToday: number;
  visitsInProgress: number;
  lateVisits: number;
  missedVisitsToday: number;
  openShifts: number;
  unassignedVisitsNext7Days: number;
  evvCompliancePercentage: number;
  credentialsExpiringIn30Days: number;
  authorizationsExpiringIn30Days: number;
  claimsPendingSubmission: number;
  claimsDenied30Days: number;
  arTotal: number;
  arOver90: number;
  documentsPendingSignature: number;
}

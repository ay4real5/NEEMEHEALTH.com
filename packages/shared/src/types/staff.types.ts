import type { Address, ISODate, ISODateTime, TimeOfDay, Timestamped, UUID } from './common.types';

export type Discipline = 'RN' | 'LPN' | 'PT' | 'OT' | 'ST' | 'HHA' | 'MSW' | 'CNA';

export type EmploymentType = 'full_time' | 'part_time' | 'per_diem' | 'contract';

export type CredentialType =
  | 'license'
  | 'certification'
  | 'cpr'
  | 'tb_test'
  | 'background_check'
  | 'drivers_license'
  | 'auto_insurance'
  | 'immunization'
  | 'competency_eval'
  | 'other';

export type CredentialStatus = 'active' | 'expiring_soon' | 'expired' | 'pending_renewal';

export interface StaffProfile extends Timestamped {
  id: UUID;
  userId: UUID;
  agencyId: UUID;
  employeeId?: string | null;
  discipline: Discipline;
  hireDate?: ISODate | null;
  terminationDate?: ISODate | null;
  employmentType: EmploymentType;
  hourlyRate?: number | null;
  perVisitRate?: number | null;
  overtimeRate?: number | null;
  mileageRate?: number | null;
  address?: Address | null;
  serviceAreaZipCodes: string[];
  maxPatients?: number | null;
  skills: string[];
  languages: string[];
  isActive: boolean;
}

export interface StaffCredential extends Timestamped {
  id: UUID;
  staffProfileId: UUID;
  credentialType: CredentialType;
  credentialName: string;
  credentialNumber?: string | null;
  issuingAuthority?: string | null;
  issueDate?: ISODate | null;
  expiryDate?: ISODate | null;
  status: CredentialStatus;
  documentId?: UUID | null;
  alertDaysBefore: number;
  verifiedBy?: UUID | null;
  verifiedAt?: ISODateTime | null;
}

export interface StaffAvailability {
  id: UUID;
  staffProfileId: UUID;
  /** 0 = Sunday … 6 = Saturday. */
  dayOfWeek: number;
  startTime: TimeOfDay;
  endTime: TimeOfDay;
  isAvailable: boolean;
  effectiveDate?: ISODate | null;
  endDate?: ISODate | null;
}

export type TimeOffType = 'vacation' | 'sick' | 'personal' | 'unpaid' | 'bereavement';
export type TimeOffStatus = 'pending' | 'approved' | 'denied' | 'cancelled';

export interface StaffTimeOff extends Timestamped {
  id: UUID;
  staffProfileId: UUID;
  startDate: ISODate;
  endDate: ISODate;
  type: TimeOffType;
  status: TimeOffStatus;
  approvedBy?: UUID | null;
  notes?: string | null;
}

/** Compliance roll-up shown on the staff list and blocking assignment. */
export interface StaffComplianceSummary {
  staffProfileId: UUID;
  isCompliant: boolean;
  expiredCredentials: number;
  expiringSoonCredentials: number;
  missingRequiredCredentials: CredentialType[];
  nextExpiryDate?: ISODate | null;
}

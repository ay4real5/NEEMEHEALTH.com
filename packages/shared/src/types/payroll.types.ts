import type { ISODate, ISODateTime, Timestamped, UUID } from './common.types';

export type PayPeriodStatus = 'open' | 'calculating' | 'pending_approval' | 'approved' | 'exported';

export interface PayPeriod extends Timestamped {
  id: UUID;
  agencyId: UUID;
  startDate: ISODate;
  endDate: ISODate;
  payDate: ISODate;
  status: PayPeriodStatus;
  totalGrossPay: number;
  totalHours: number;
  totalVisits: number;
  approvedBy?: UUID | null;
  approvedAt?: ISODateTime | null;
  exportedAt?: ISODateTime | null;
  exportFormat?: PayrollExportFormat | null;
}

export type PayLineSource = 'visit' | 'mileage' | 'travel_time' | 'bonus' | 'adjustment' | 'oncall';

/**
 * One earnings line. Visit lines are derived only from EVV-verified visits -
 * an unverified visit never reaches payroll.
 */
export interface PayLine {
  id: UUID;
  payPeriodId: UUID;
  staffProfileId: UUID;
  source: PayLineSource;
  visitId?: UUID | null;
  evvRecordId?: UUID | null;
  serviceDate: ISODate;
  description: string;
  hours?: number | null;
  miles?: number | null;
  rate: number;
  amount: number;
  isOvertime: boolean;
  isHolidayPay: boolean;
}

export interface StaffPaySummary {
  staffProfileId: UUID;
  staffName: string;
  employeeId?: string | null;
  regularHours: number;
  overtimeHours: number;
  visitCount: number;
  mileageTotal: number;
  regularPay: number;
  overtimePay: number;
  mileagePay: number;
  bonusPay: number;
  adjustments: number;
  grossPay: number;
}

export type PayrollExportFormat = 'adp' | 'gusto' | 'quickbooks' | 'paychex' | 'csv';

export interface PayrollExport extends Timestamped {
  id: UUID;
  payPeriodId: UUID;
  format: PayrollExportFormat;
  fileUrl: string;
  recordCount: number;
  generatedBy: UUID;
}

/** Agency-level pay rules applied when a period is calculated. */
export interface PayRules {
  agencyId: UUID;
  /** Weekly hours before overtime applies (FLSA default is 40). */
  overtimeThresholdHours: number;
  overtimeMultiplier: number;
  /** Some states require daily overtime past N hours. */
  dailyOvertimeThresholdHours?: number | null;
  payMileage: boolean;
  payTravelTime: boolean;
  holidayMultiplier: number;
  holidays: ISODate[];
  /** Minimum minutes billed for a visit regardless of actual duration. */
  minimumVisitMinutes?: number | null;
  /** Round clock times to this many minutes; 0 disables rounding. */
  roundToMinutes: number;
}

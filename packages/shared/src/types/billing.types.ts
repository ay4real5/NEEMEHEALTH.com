import type { Address, ISODate, ISODateTime, Timestamped, UUID } from './common.types';

export type PayerType =
  | 'medicare'
  | 'medicaid'
  | 'managed_care'
  | 'commercial'
  | 'va'
  | 'private_pay'
  | 'workers_comp'
  | 'long_term_care';

export type BillingFormat = 'edi_837p' | 'edi_837i' | 'cms_1500' | 'ub_04' | 'invoice';

export interface Payer extends Timestamped {
  id: UUID;
  agencyId: UUID;
  name: string;
  payerType: PayerType;
  /** Clearinghouse payer id used in the 837 NM1 loop. */
  payerId?: string | null;
  billingFormat: BillingFormat;
  address?: Address | null;
  phone?: string | null;
  /** Days after service date the payer stops accepting a claim. */
  timelyFilingDays: number;
  requiresAuthorization: boolean;
  requiresEvv: boolean;
  isActive: boolean;
}

export interface ServiceCode extends Timestamped {
  id: UUID;
  agencyId: UUID;
  /** HCPCS / CPT, e.g. G0151, T1021. */
  code: string;
  description: string;
  /** Institutional revenue code for 837I / UB-04. */
  revenueCode?: string | null;
  modifiers: string[];
  /** How the payer measures the service. */
  unitType: 'visit' | 'hour' | 'quarter_hour' | 'day' | 'episode';
  isActive: boolean;
}

export interface PayerRate extends Timestamped {
  id: UUID;
  payerId: UUID;
  serviceCodeId: UUID;
  rate: number;
  effectiveDate: ISODate;
  endDate?: ISODate | null;
}

export type ClaimStatus =
  | 'draft'
  | 'pending_qa'
  | 'qa_failed'
  | 'ready_to_bill'
  | 'submitted'
  | 'accepted'
  | 'rejected'
  | 'denied'
  | 'partially_paid'
  | 'paid'
  | 'appealed'
  | 'written_off'
  | 'voided';

export interface ClaimLine {
  id: UUID;
  claimId: UUID;
  visitId?: UUID | null;
  serviceDate: ISODate;
  serviceCode: string;
  modifiers: string[];
  revenueCode?: string | null;
  units: number;
  unitRate: number;
  chargeAmount: number;
  allowedAmount?: number | null;
  paidAmount?: number | null;
  adjustmentAmount?: number | null;
  diagnosisPointers: number[];
  /** CARC codes from the 835 CAS segment when the line is adjusted. */
  denialCodes: string[];
}

export interface Claim extends Timestamped {
  id: UUID;
  agencyId: UUID;
  patientId: UUID;
  payerId: UUID;
  /** Agency-assigned control number - the 837 CLM01. */
  claimNumber: string;
  claimType: BillingFormat;
  status: ClaimStatus;
  statementFromDate: ISODate;
  statementToDate: ISODate;
  totalChargeAmount: number;
  totalPaidAmount: number;
  totalAdjustmentAmount: number;
  patientResponsibility: number;
  diagnosisCodes: string[];
  authorizationNumber?: string | null;
  /** Payer-assigned identifier once the claim is adjudicated. */
  payerClaimControlNumber?: string | null;
  submittedAt?: ISODateTime | null;
  acceptedAt?: ISODateTime | null;
  paidAt?: ISODateTime | null;
  /** Where the generated X12 837 lives in S3. */
  ediFileUrl?: string | null;
  rejectionReason?: string | null;
  denialCodes: string[];
  lines: ClaimLine[];
  isCorrected: boolean;
  originalClaimId?: UUID | null;
}

/** A pre-billing QA rule failure. Blocking failures stop submission. */
export interface PreBillingIssue {
  code: string;
  severity: 'blocking' | 'warning';
  message: string;
  visitId?: UUID;
  field?: string;
}

export interface PreBillingCheckResult {
  visitId: UUID;
  isBillable: boolean;
  issues: PreBillingIssue[];
}

export type RemittanceStatus = 'received' | 'posted' | 'partially_posted' | 'review_required';

/** Parsed EDI 835 electronic remittance advice. */
export interface Remittance extends Timestamped {
  id: UUID;
  agencyId: UUID;
  payerId: UUID;
  checkOrEftNumber: string;
  paymentMethod: 'check' | 'eft' | 'virtual_card' | 'non_payment';
  paymentAmount: number;
  paymentDate: ISODate;
  status: RemittanceStatus;
  rawFileUrl?: string | null;
  claimPayments: RemittanceClaimPayment[];
}

export interface RemittanceClaimPayment {
  id: UUID;
  remittanceId: UUID;
  claimId?: UUID | null;
  payerClaimControlNumber: string;
  claimStatusCode: string;
  chargeAmount: number;
  paidAmount: number;
  patientResponsibility: number;
  adjustments: RemittanceAdjustment[];
}

export interface RemittanceAdjustment {
  /** CAS01 group code: CO, PR, OA, PI, CR. */
  groupCode: string;
  /** CAS02 claim adjustment reason code. */
  reasonCode: string;
  amount: number;
  quantity?: number;
}

/** EDI 270/271 eligibility check. */
export interface EligibilityCheck extends Timestamped {
  id: UUID;
  patientId: UUID;
  payerId: UUID;
  checkedAt: ISODateTime;
  status: 'active' | 'inactive' | 'unknown' | 'error';
  coverageStartDate?: ISODate | null;
  coverageEndDate?: ISODate | null;
  planName?: string | null;
  copayAmount?: number | null;
  coinsurancePercent?: number | null;
  deductibleTotal?: number | null;
  deductibleRemaining?: number | null;
  outOfPocketRemaining?: number | null;
  rawResponse?: Record<string, unknown> | null;
  errorMessage?: string | null;
}

export type InvoiceStatus = 'draft' | 'sent' | 'partially_paid' | 'paid' | 'overdue' | 'void';

/** Private-pay invoicing, outside the EDI path. */
export interface Invoice extends Timestamped {
  id: UUID;
  agencyId: UUID;
  patientId: UUID;
  invoiceNumber: string;
  status: InvoiceStatus;
  issueDate: ISODate;
  dueDate: ISODate;
  periodStart: ISODate;
  periodEnd: ISODate;
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  lines: InvoiceLine[];
  pdfUrl?: string | null;
  sentAt?: ISODateTime | null;
}

export interface InvoiceLine {
  id: UUID;
  invoiceId: UUID;
  visitId?: UUID | null;
  description: string;
  serviceDate: ISODate;
  quantity: number;
  unitRate: number;
  amount: number;
}

export interface Payment extends Timestamped {
  id: UUID;
  agencyId: UUID;
  patientId?: UUID | null;
  claimId?: UUID | null;
  invoiceId?: UUID | null;
  remittanceId?: UUID | null;
  amount: number;
  paymentDate: ISODate;
  method: 'check' | 'eft' | 'cash' | 'credit_card' | 'adjustment' | 'writeoff';
  referenceNumber?: string | null;
  notes?: string | null;
}

export interface ArAgingBucket {
  label: '0-30' | '31-60' | '61-90' | '91-120' | '120+';
  amount: number;
  claimCount: number;
}

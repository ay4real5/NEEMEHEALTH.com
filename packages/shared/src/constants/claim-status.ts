import type { ClaimStatus } from '../types/billing.types';

/** Statuses a claim may move to from each state. Anything else is rejected. */
export const CLAIM_STATUS_TRANSITIONS: Record<ClaimStatus, ClaimStatus[]> = {
  draft: ['pending_qa', 'voided'],
  pending_qa: ['qa_failed', 'ready_to_bill', 'draft'],
  qa_failed: ['draft', 'pending_qa', 'voided'],
  ready_to_bill: ['submitted', 'draft', 'voided'],
  submitted: ['accepted', 'rejected'],
  accepted: ['paid', 'partially_paid', 'denied'],
  rejected: ['draft', 'voided'],
  denied: ['appealed', 'written_off', 'draft'],
  partially_paid: ['paid', 'appealed', 'written_off'],
  paid: ['appealed'],
  appealed: ['paid', 'partially_paid', 'denied', 'written_off'],
  written_off: [],
  voided: [],
};

export function canTransitionClaim(from: ClaimStatus, to: ClaimStatus): boolean {
  return CLAIM_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}

/** Statuses that count toward accounts receivable. */
export const AR_OPEN_STATUSES: ClaimStatus[] = [
  'submitted',
  'accepted',
  'partially_paid',
  'appealed',
];

/** Statuses that need a human to act. */
export const CLAIM_ACTION_REQUIRED_STATUSES: ClaimStatus[] = [
  'qa_failed',
  'rejected',
  'denied',
];

export const CLAIM_STATUS_LABELS: Record<ClaimStatus, string> = {
  draft: 'Draft',
  pending_qa: 'Pending QA',
  qa_failed: 'QA Failed',
  ready_to_bill: 'Ready to Bill',
  submitted: 'Submitted',
  accepted: 'Accepted',
  rejected: 'Rejected',
  denied: 'Denied',
  partially_paid: 'Partially Paid',
  paid: 'Paid',
  appealed: 'Appealed',
  written_off: 'Written Off',
  voided: 'Voided',
};

/** X12 277 / 835 claim status category codes, mapped to our internal status. */
export const X12_STATUS_MAP: Record<string, ClaimStatus> = {
  A1: 'accepted',
  A2: 'accepted',
  A3: 'rejected',
  A4: 'rejected',
  A6: 'rejected',
  A7: 'rejected',
  A8: 'rejected',
  P1: 'submitted',
  P2: 'submitted',
  P3: 'submitted',
  F1: 'paid',
  F2: 'denied',
  F3: 'partially_paid',
  F4: 'denied',
  R1: 'rejected',
};

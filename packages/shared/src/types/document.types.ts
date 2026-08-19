import type { ISODateTime, Timestamped, UUID } from './common.types';

export type DocumentCategory =
  | 'clinical'
  | 'physician_order'
  | 'care_plan'
  | 'assessment'
  | 'consent'
  | 'insurance'
  | 'credential'
  | 'hr'
  | 'billing'
  | 'correspondence'
  | 'signature'
  | 'other';

export type DocumentStatus =
  | 'uploaded'
  | 'pending_signature'
  | 'signed'
  | 'faxed'
  | 'archived'
  | 'void';

export interface StoredDocument extends Timestamped {
  id: UUID;
  agencyId: UUID;
  category: DocumentCategory;
  status: DocumentStatus;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  /** S3 object key. Never handed to a client directly - sign it first. */
  storageKey: string;
  checksumSha256: string;
  /** Owning record, e.g. a patient, staff member, or claim. */
  ownerType: 'patient' | 'staff' | 'visit' | 'claim' | 'agency';
  ownerId: UUID;
  uploadedBy: UUID;
  version: number;
  previousVersionId?: UUID | null;
  /** True when the document contains PHI - drives extra audit logging. */
  containsPhi: boolean;
  expiresAt?: ISODateTime | null;
}

export interface PresignedUpload {
  documentId: UUID;
  uploadUrl: string;
  storageKey: string;
  expiresAt: ISODateTime;
  requiredHeaders: Record<string, string>;
}

export type SignatureType = 'drawn' | 'typed' | 'click_to_sign';
export type SignerRole = 'patient' | 'caregiver' | 'physician' | 'supervisor' | 'representative';

export interface SignatureRequest extends Timestamped {
  id: UUID;
  documentId: UUID;
  signerRole: SignerRole;
  signerUserId?: UUID | null;
  signerName: string;
  signerEmail?: string | null;
  status: 'pending' | 'signed' | 'declined' | 'expired';
  signedAt?: ISODateTime | null;
  signatureType?: SignatureType | null;
  signatureImageKey?: string | null;
  /** Captured for the audit trail per E-SIGN / HIPAA attestation. */
  ipAddress?: string | null;
  userAgent?: string | null;
  expiresAt?: ISODateTime | null;
}

export interface FaxTransmission extends Timestamped {
  id: UUID;
  documentId: UUID;
  toFaxNumber: string;
  status: 'queued' | 'sending' | 'sent' | 'failed';
  pageCount?: number | null;
  providerReference?: string | null;
  errorMessage?: string | null;
  sentAt?: ISODateTime | null;
}

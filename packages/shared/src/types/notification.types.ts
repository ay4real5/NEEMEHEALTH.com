import type { ISODateTime, Timestamped, UUID } from './common.types';

export type NotificationChannel = 'sms' | 'email' | 'push' | 'in_app';

export type NotificationType =
  | 'shift_assigned'
  | 'shift_updated'
  | 'shift_cancelled'
  | 'shift_reminder'
  | 'open_shift_broadcast'
  | 'open_shift_claimed'
  | 'missed_visit'
  | 'late_arrival'
  | 'no_show'
  | 'clock_out_overdue'
  | 'credential_expiring'
  | 'credential_expired'
  | 'authorization_expiring'
  | 'authorization_exhausted'
  | 'care_plan_expiring'
  | 'document_signature_required'
  | 'claim_rejected'
  | 'claim_denied'
  | 'evv_exception'
  | 'message_received'
  | 'system_alert';

export type NotificationPriority = 'low' | 'normal' | 'high' | 'critical';

export type DeliveryStatus = 'queued' | 'sent' | 'delivered' | 'failed' | 'read' | 'suppressed';

export interface Notification extends Timestamped {
  id: UUID;
  agencyId: UUID;
  recipientUserId: UUID;
  type: NotificationType;
  priority: NotificationPriority;
  /** Short subject line. Must not contain PHI when sent over SMS or email. */
  title: string;
  body: string;
  /** Deep-link target, e.g. `/visits/{id}`. */
  actionUrl?: string | null;
  relatedResourceType?: string | null;
  relatedResourceId?: UUID | null;
  readAt?: ISODateTime | null;
  deliveries: NotificationDelivery[];
}

export interface NotificationDelivery {
  id: UUID;
  notificationId: UUID;
  channel: NotificationChannel;
  status: DeliveryStatus;
  providerMessageId?: string | null;
  attemptCount: number;
  sentAt?: ISODateTime | null;
  deliveredAt?: ISODateTime | null;
  failedAt?: ISODateTime | null;
  errorMessage?: string | null;
}

/** Per-user opt-in matrix. Critical alerts ignore channel opt-outs. */
export interface NotificationPreference {
  userId: UUID;
  type: NotificationType;
  channels: NotificationChannel[];
  isEnabled: boolean;
  /** Local-time quiet hours, e.g. `22:00`-`07:00`. Critical alerts override. */
  quietHoursStart?: string | null;
  quietHoursEnd?: string | null;
}

export interface SecureMessage extends Timestamped {
  id: UUID;
  agencyId: UUID;
  threadId: UUID;
  senderId: UUID;
  body: string;
  attachmentIds: UUID[];
  readBy: UUID[];
}

export interface MessageThread extends Timestamped {
  id: UUID;
  agencyId: UUID;
  subject?: string | null;
  participantIds: UUID[];
  /** Set when the thread is about a specific patient - drives PHI auditing. */
  patientId?: UUID | null;
  lastMessageAt?: ISODateTime | null;
  isArchived: boolean;
}

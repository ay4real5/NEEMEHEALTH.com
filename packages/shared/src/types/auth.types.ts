import type { ISODateTime, Timestamped, UUID } from './common.types';
import type { Discipline } from './staff.types';

export type UserRole =
  | 'super_admin'
  | 'admin'
  | 'supervisor'
  | 'nurse'
  | 'caregiver'
  | 'billing_staff'
  | 'office_staff'
  | 'patient';

/** `resource:action`, e.g. `patients:read`. See constants/permissions.ts. */
export type Permission = string;

export interface User extends Timestamped {
  id: UUID;
  agencyId: UUID;
  email: string;
  firstName: string;
  lastName: string;
  phone?: string | null;
  role: UserRole;
  isActive: boolean;
  is2faEnabled: boolean;
  lastLoginAt?: ISODateTime | null;
}

/** JWT access-token payload. Deliberately carries no PHI. */
export interface JwtPayload {
  sub: UUID;
  agencyId: UUID;
  role: UserRole;
  permissions: Permission[];
  /** Session id — lets us revoke a single device without a global logout. */
  sid: UUID;
  iat: number;
  exp: number;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  tokenType: 'Bearer';
}

export interface LoginRequest {
  email: string;
  password: string;
  /** TOTP code, required when the account has 2FA enabled. */
  totpCode?: string;
  deviceInfo?: string;
}

export interface LoginResponse {
  user: User;
  tokens: AuthTokens;
  /** True when credentials were valid but a TOTP code is still needed. */
  requires2fa?: boolean;
}

export interface AuthenticatedUser {
  id: UUID;
  agencyId: UUID;
  email: string;
  role: UserRole;
  permissions: Permission[];
  sessionId: UUID;
  /** Present when the user is also a clinician/caregiver. */
  staffProfileId?: UUID;
  discipline?: Discipline;
}

export interface AuditLogEntry {
  id: string;
  agencyId: UUID;
  userId?: UUID | null;
  action: string;
  resourceType?: string | null;
  resourceId?: UUID | null;
  /** PHI is redacted before this is persisted. */
  details?: Record<string, unknown> | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  createdAt: ISODateTime;
}

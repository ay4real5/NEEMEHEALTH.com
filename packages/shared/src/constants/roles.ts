import type { UserRole } from '../types/auth.types';
import { ALL_PERMISSIONS, PERMISSIONS, type PermissionValue } from './permissions';

const P = PERMISSIONS;

/**
 * Default permission sets per built-in role, applied when an agency is seeded.
 * Agencies can create custom roles on top; these are the floor, not a cage.
 *
 * Minimum-necessary (HIPAA 164.502(b)) is the guiding rule: billing staff get
 * demographics and claims but no clinical notes; caregivers see only what the
 * visit in front of them requires.
 */
export const ROLE_PERMISSIONS: Record<UserRole, PermissionValue[]> = {
  super_admin: ALL_PERMISSIONS,

  admin: ALL_PERMISSIONS.filter(
    // Only a super_admin may hard-delete PHI records.
    (p) => p !== P.PATIENTS_DELETE && p !== P.USERS_DELETE,
  ),

  supervisor: [
    P.PATIENTS_CREATE, P.PATIENTS_READ, P.PATIENTS_UPDATE,
    P.CLINICAL_READ, P.CLINICAL_UPDATE,
    P.ASSESSMENTS_CREATE, P.ASSESSMENTS_READ, P.ASSESSMENTS_UPDATE, P.ASSESSMENTS_APPROVE,
    P.CARE_PLANS_CREATE, P.CARE_PLANS_READ, P.CARE_PLANS_UPDATE, P.CARE_PLANS_APPROVE,
    P.MEDICATIONS_CREATE, P.MEDICATIONS_READ, P.MEDICATIONS_UPDATE,
    P.PHYSICIAN_ORDERS_CREATE, P.PHYSICIAN_ORDERS_READ, P.PHYSICIAN_ORDERS_UPDATE,
    P.STAFF_READ, P.STAFF_UPDATE,
    P.CREDENTIALS_READ, P.CREDENTIALS_UPDATE, P.CREDENTIALS_APPROVE,
    P.SCHEDULING_CREATE, P.SCHEDULING_READ, P.SCHEDULING_UPDATE, P.SCHEDULING_DELETE,
    P.OPEN_SHIFTS_CREATE, P.OPEN_SHIFTS_READ, P.OPEN_SHIFTS_UPDATE, P.OPEN_SHIFTS_APPROVE,
    P.VISITS_READ, P.VISITS_UPDATE,
    P.VISIT_NOTES_READ, P.VISIT_NOTES_UPDATE, P.VISIT_NOTES_APPROVE,
    P.EVV_READ, P.EVV_UPDATE, P.EVV_APPROVE,
    P.LIVE_MONITOR_READ,
    P.DOCUMENTS_CREATE, P.DOCUMENTS_READ, P.DOCUMENTS_UPDATE,
    P.MESSAGES_CREATE, P.MESSAGES_READ,
    P.NOTIFICATIONS_READ, P.NOTIFICATIONS_CREATE,
    P.REPORTS_READ, P.REPORTS_EXPORT,
    P.COMPLIANCE_READ,
    P.USERS_READ,
  ],

  nurse: [
    P.PATIENTS_READ, P.PATIENTS_UPDATE,
    P.CLINICAL_READ, P.CLINICAL_UPDATE,
    P.ASSESSMENTS_CREATE, P.ASSESSMENTS_READ, P.ASSESSMENTS_UPDATE,
    P.CARE_PLANS_CREATE, P.CARE_PLANS_READ, P.CARE_PLANS_UPDATE,
    P.MEDICATIONS_CREATE, P.MEDICATIONS_READ, P.MEDICATIONS_UPDATE,
    P.PHYSICIAN_ORDERS_CREATE, P.PHYSICIAN_ORDERS_READ,
    P.SCHEDULING_READ,
    P.OPEN_SHIFTS_READ, P.OPEN_SHIFTS_UPDATE,
    P.VISITS_READ, P.VISITS_UPDATE,
    P.VISIT_NOTES_CREATE, P.VISIT_NOTES_READ, P.VISIT_NOTES_UPDATE,
    P.EVV_CREATE, P.EVV_READ,
    P.DOCUMENTS_CREATE, P.DOCUMENTS_READ,
    P.MESSAGES_CREATE, P.MESSAGES_READ,
    P.NOTIFICATIONS_READ,
    P.STAFF_READ,
  ],

  // Aides document their own visits; no chart-wide clinical editing.
  caregiver: [
    P.PATIENTS_READ,
    P.CLINICAL_READ,
    P.CARE_PLANS_READ,
    P.MEDICATIONS_READ,
    P.SCHEDULING_READ,
    P.OPEN_SHIFTS_READ, P.OPEN_SHIFTS_UPDATE,
    P.VISITS_READ, P.VISITS_UPDATE,
    P.VISIT_NOTES_CREATE, P.VISIT_NOTES_READ, P.VISIT_NOTES_UPDATE,
    P.EVV_CREATE, P.EVV_READ,
    P.DOCUMENTS_CREATE, P.DOCUMENTS_READ,
    P.MESSAGES_CREATE, P.MESSAGES_READ,
    P.NOTIFICATIONS_READ,
  ],

  // Demographics and financials only - deliberately no clinical notes.
  billing_staff: [
    P.PATIENTS_READ, P.PATIENTS_UPDATE,
    P.VISITS_READ,
    P.EVV_READ, P.EVV_EXPORT,
    P.BILLING_READ, P.BILLING_UPDATE,
    P.CLAIMS_CREATE, P.CLAIMS_READ, P.CLAIMS_UPDATE, P.CLAIMS_EXPORT,
    P.ELIGIBILITY_READ, P.ELIGIBILITY_CREATE,
    P.INVOICES_CREATE, P.INVOICES_READ, P.INVOICES_UPDATE,
    P.PAYMENTS_CREATE, P.PAYMENTS_READ,
    P.DOCUMENTS_READ,
    P.REPORTS_READ, P.REPORTS_EXPORT,
    P.NOTIFICATIONS_READ,
  ],

  office_staff: [
    P.PATIENTS_CREATE, P.PATIENTS_READ, P.PATIENTS_UPDATE,
    P.STAFF_READ,
    P.CREDENTIALS_READ, P.CREDENTIALS_CREATE, P.CREDENTIALS_UPDATE,
    P.SCHEDULING_CREATE, P.SCHEDULING_READ, P.SCHEDULING_UPDATE,
    P.OPEN_SHIFTS_CREATE, P.OPEN_SHIFTS_READ, P.OPEN_SHIFTS_UPDATE,
    P.VISITS_READ, P.VISITS_UPDATE,
    P.EVV_READ,
    P.LIVE_MONITOR_READ,
    P.DOCUMENTS_CREATE, P.DOCUMENTS_READ, P.DOCUMENTS_UPDATE,
    P.MESSAGES_CREATE, P.MESSAGES_READ,
    P.NOTIFICATIONS_READ, P.NOTIFICATIONS_CREATE,
    P.REPORTS_READ,
  ],

  // Portal users. Row-level scoping to their own chart happens in the service
  // layer; these permissions only open the door.
  patient: [
    P.PATIENTS_READ,
    P.CARE_PLANS_READ,
    P.VISITS_READ,
    P.DOCUMENTS_READ,
    P.MESSAGES_CREATE, P.MESSAGES_READ,
    P.NOTIFICATIONS_READ,
  ],
};

/** Roles that may sign into the admin web dashboard. */
export const WEB_DASHBOARD_ROLES: UserRole[] = [
  'super_admin',
  'admin',
  'supervisor',
  'nurse',
  'billing_staff',
  'office_staff',
];

/** Roles that may sign into the mobile caregiver app. */
export const MOBILE_APP_ROLES: UserRole[] = ['nurse', 'caregiver', 'supervisor'];

/** Roles that may sign into the patient portal. */
export const PORTAL_ROLES: UserRole[] = ['patient'];

/** Roles that carry a clinical licence and can sign clinical documentation. */
export const CLINICAL_ROLES: UserRole[] = ['nurse', 'supervisor'];

export function permissionsForRole(role: UserRole): PermissionValue[] {
  return ROLE_PERMISSIONS[role] ?? [];
}

export function roleHasPermission(role: UserRole, permission: string): boolean {
  return permissionsForRole(role).includes(permission as PermissionValue);
}

/**
 * Permission catalogue. Every protected route names one of these; the RBAC
 * guard resolves the caller's role to a permission set and compares.
 *
 * Format is `resource:action` so a resource can be swept with a prefix match.
 */

export const RESOURCES = [
  'patients',
  'clinical',
  'assessments',
  'care_plans',
  'medications',
  'physician_orders',
  'staff',
  'credentials',
  'scheduling',
  'open_shifts',
  'visits',
  'visit_notes',
  'evv',
  'live_monitor',
  'billing',
  'claims',
  'eligibility',
  'invoices',
  'payments',
  'payroll',
  'documents',
  'notifications',
  'messages',
  'reports',
  'compliance',
  'audit_logs',
  'users',
  'roles',
  'agency_settings',
] as const;

export type Resource = (typeof RESOURCES)[number];

export const ACTIONS = ['create', 'read', 'update', 'delete', 'approve', 'export'] as const;
export type Action = (typeof ACTIONS)[number];

export const PERMISSIONS = {
  // Patients & clinical
  PATIENTS_CREATE: 'patients:create',
  PATIENTS_READ: 'patients:read',
  PATIENTS_UPDATE: 'patients:update',
  PATIENTS_DELETE: 'patients:delete',
  PATIENTS_EXPORT: 'patients:export',

  CLINICAL_READ: 'clinical:read',
  CLINICAL_UPDATE: 'clinical:update',

  ASSESSMENTS_CREATE: 'assessments:create',
  ASSESSMENTS_READ: 'assessments:read',
  ASSESSMENTS_UPDATE: 'assessments:update',
  ASSESSMENTS_APPROVE: 'assessments:approve',

  CARE_PLANS_CREATE: 'care_plans:create',
  CARE_PLANS_READ: 'care_plans:read',
  CARE_PLANS_UPDATE: 'care_plans:update',
  CARE_PLANS_APPROVE: 'care_plans:approve',

  MEDICATIONS_CREATE: 'medications:create',
  MEDICATIONS_READ: 'medications:read',
  MEDICATIONS_UPDATE: 'medications:update',

  PHYSICIAN_ORDERS_CREATE: 'physician_orders:create',
  PHYSICIAN_ORDERS_READ: 'physician_orders:read',
  PHYSICIAN_ORDERS_UPDATE: 'physician_orders:update',

  // Staff
  STAFF_CREATE: 'staff:create',
  STAFF_READ: 'staff:read',
  STAFF_UPDATE: 'staff:update',
  STAFF_DELETE: 'staff:delete',
  CREDENTIALS_CREATE: 'credentials:create',
  CREDENTIALS_READ: 'credentials:read',
  CREDENTIALS_UPDATE: 'credentials:update',
  CREDENTIALS_APPROVE: 'credentials:approve',

  // Scheduling
  SCHEDULING_CREATE: 'scheduling:create',
  SCHEDULING_READ: 'scheduling:read',
  SCHEDULING_UPDATE: 'scheduling:update',
  SCHEDULING_DELETE: 'scheduling:delete',
  OPEN_SHIFTS_CREATE: 'open_shifts:create',
  OPEN_SHIFTS_READ: 'open_shifts:read',
  OPEN_SHIFTS_UPDATE: 'open_shifts:update',
  OPEN_SHIFTS_APPROVE: 'open_shifts:approve',

  VISITS_READ: 'visits:read',
  VISITS_UPDATE: 'visits:update',
  VISIT_NOTES_CREATE: 'visit_notes:create',
  VISIT_NOTES_READ: 'visit_notes:read',
  VISIT_NOTES_UPDATE: 'visit_notes:update',
  VISIT_NOTES_APPROVE: 'visit_notes:approve',

  // EVV
  EVV_CREATE: 'evv:create',
  EVV_READ: 'evv:read',
  EVV_UPDATE: 'evv:update',
  EVV_APPROVE: 'evv:approve',
  EVV_EXPORT: 'evv:export',
  LIVE_MONITOR_READ: 'live_monitor:read',

  // Billing
  BILLING_READ: 'billing:read',
  BILLING_UPDATE: 'billing:update',
  CLAIMS_CREATE: 'claims:create',
  CLAIMS_READ: 'claims:read',
  CLAIMS_UPDATE: 'claims:update',
  CLAIMS_APPROVE: 'claims:approve',
  CLAIMS_EXPORT: 'claims:export',
  ELIGIBILITY_READ: 'eligibility:read',
  ELIGIBILITY_CREATE: 'eligibility:create',
  INVOICES_CREATE: 'invoices:create',
  INVOICES_READ: 'invoices:read',
  INVOICES_UPDATE: 'invoices:update',
  PAYMENTS_CREATE: 'payments:create',
  PAYMENTS_READ: 'payments:read',

  // Payroll
  PAYROLL_READ: 'payroll:read',
  PAYROLL_UPDATE: 'payroll:update',
  PAYROLL_APPROVE: 'payroll:approve',
  PAYROLL_EXPORT: 'payroll:export',

  // Documents & comms
  DOCUMENTS_CREATE: 'documents:create',
  DOCUMENTS_READ: 'documents:read',
  DOCUMENTS_UPDATE: 'documents:update',
  DOCUMENTS_DELETE: 'documents:delete',
  MESSAGES_CREATE: 'messages:create',
  MESSAGES_READ: 'messages:read',
  NOTIFICATIONS_READ: 'notifications:read',
  NOTIFICATIONS_CREATE: 'notifications:create',

  // Reporting & compliance
  REPORTS_READ: 'reports:read',
  REPORTS_EXPORT: 'reports:export',
  COMPLIANCE_READ: 'compliance:read',
  COMPLIANCE_UPDATE: 'compliance:update',
  AUDIT_LOGS_READ: 'audit_logs:read',
  AUDIT_LOGS_EXPORT: 'audit_logs:export',

  // Administration
  USERS_CREATE: 'users:create',
  USERS_READ: 'users:read',
  USERS_UPDATE: 'users:update',
  USERS_DELETE: 'users:delete',
  ROLES_CREATE: 'roles:create',
  ROLES_READ: 'roles:read',
  ROLES_UPDATE: 'roles:update',
  AGENCY_SETTINGS_READ: 'agency_settings:read',
  AGENCY_SETTINGS_UPDATE: 'agency_settings:update',
} as const;

export type PermissionKey = keyof typeof PERMISSIONS;
export type PermissionValue = (typeof PERMISSIONS)[PermissionKey];

export const ALL_PERMISSIONS: PermissionValue[] = Object.values(PERMISSIONS);

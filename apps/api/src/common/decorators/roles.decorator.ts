import { SetMetadata } from '@nestjs/common';
import type { UserRole } from '@alora/shared';

export const ROLES_KEY = 'roles';

/** Restrict a route to specific roles. Prefer @RequirePermissions where possible. */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

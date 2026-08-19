import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthenticatedUser, UserRole } from '@alora/shared';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';

/**
 * Role and permission enforcement.
 *
 * Permissions are resolved once at login and carried in the access token, so
 * this check costs nothing per request. The trade-off is that a permission
 * change takes effect at the next token refresh (15 minutes at most) rather
 * than instantly - acceptable for grants, and for an urgent revocation the
 * operator deactivates the user, which the token strategy checks on every
 * request.
 */
@Injectable()
export class RbacGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredPermissions?.length && !requiredRoles?.length) return true;

    const request = context.switchToHttp().getRequest();
    const user = request.user as AuthenticatedUser | undefined;

    if (!user) throw new ForbiddenException('Access denied.');

    if (requiredRoles?.length && !requiredRoles.includes(user.role)) {
      throw new ForbiddenException('Access denied.');
    }

    if (requiredPermissions?.length) {
      // Every listed permission must be held, not merely one of them.
      const missing = requiredPermissions.filter((p) => !user.permissions.includes(p));
      if (missing.length > 0) {
        // The message names what is missing: this is an authorisation failure
        // for an already-authenticated user, so it leaks nothing they could not
        // discover from their own role, and it makes support tractable.
        throw new ForbiddenException(
          `Missing required permission${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.`,
        );
      }
    }

    return true;
  }
}

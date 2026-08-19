import { SetMetadata } from '@nestjs/common';
import type { AuditAction } from '@alora/shared';

export const AUDIT_ACTION_KEY = 'auditAction';
export const AUDIT_RESOURCE_KEY = 'auditResource';

/**
 * Marks a route for the audit interceptor. `resourceType` names the table and
 * the interceptor pulls the resource id from the route params or the response.
 */
export const Audit = (action: AuditAction | string, resourceType?: string) => {
  return (target: object, key?: string | symbol, descriptor?: PropertyDescriptor) => {
    SetMetadata(AUDIT_ACTION_KEY, action)(target, key as string, descriptor as PropertyDescriptor);
    if (resourceType) {
      SetMetadata(AUDIT_RESOURCE_KEY, resourceType)(
        target,
        key as string,
        descriptor as PropertyDescriptor,
      );
    }
  };
};

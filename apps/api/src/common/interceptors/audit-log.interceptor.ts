import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, tap } from 'rxjs';
import type { AuthenticatedUser } from '@alora/shared';
import { AUDIT_ACTION_KEY, AUDIT_RESOURCE_KEY } from '../decorators/audit-log.decorator';
import { AuditService } from '../services/audit.service';

/**
 * Writes an audit entry for any route decorated with @Audit.
 *
 * The entry is written after the handler succeeds, so a rejected request does
 * not appear as an access that happened. Failures are audited separately by the
 * exception filter, which is what catches the "tried to open a chart they had
 * no rights to" case.
 */
@Injectable()
export class AuditLogInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const action = this.reflector.get<string>(AUDIT_ACTION_KEY, context.getHandler());
    if (!action) return next.handle();

    const resourceType = this.reflector.get<string>(AUDIT_RESOURCE_KEY, context.getHandler());
    const request = context.switchToHttp().getRequest();
    const user = request.user as AuthenticatedUser | undefined;

    return next.handle().pipe(
      tap((response) => {
        if (!user?.agencyId) return;

        this.audit.recordAsync({
          agencyId: user.agencyId,
          userId: user.id,
          action,
          resourceType,
          resourceId: this.resolveResourceId(request, response),
          details: {
            method: request.method,
            path: request.route?.path ?? request.url,
            params: request.params,
            query: request.query,
            // The body is redacted inside AuditService before it is persisted.
            body: request.body,
          },
          ipAddress: request.ip,
          userAgent: request.headers?.['user-agent'],
          correlationId: request.correlationId,
        });
      }),
    );
  }

  /**
   * Prefer the route's own id param; fall back to the id of whatever the
   * handler returned, which covers create endpoints where no param exists yet.
   */
  private resolveResourceId(
    request: { params?: Record<string, string> },
    response: unknown,
  ): string | null {
    const params = request.params ?? {};
    const fromParams = params.id ?? params.patientId ?? params.visitId ?? params.staffId;
    if (fromParams) return fromParams;

    if (response && typeof response === 'object' && 'id' in response) {
      const id = (response as { id: unknown }).id;
      if (typeof id === 'string') return id;
    }
    return null;
  }
}

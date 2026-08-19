import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, map } from 'rxjs';
import type { ApiSuccess } from '@alora/shared';

/** Wraps every successful response in the standard envelope. */
@Injectable()
export class TransformInterceptor<T> implements NestInterceptor<T, ApiSuccess<T>> {
  intercept(context: ExecutionContext, next: CallHandler): Observable<ApiSuccess<T>> {
    const request = context.switchToHttp().getRequest();
    return next.handle().pipe(
      map((data: T) => ({
        success: true as const,
        data,
        correlationId: request.correlationId ?? '',
        timestamp: new Date().toISOString(),
      })),
    );
  }
}

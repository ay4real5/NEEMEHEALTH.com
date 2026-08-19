import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  RequestTimeoutException,
} from '@nestjs/common';
import { Observable, TimeoutError, catchError, throwError, timeout } from 'rxjs';

/**
 * Caps request duration so a stuck upstream (clearinghouse, aggregator, maps)
 * cannot hold a connection open indefinitely. Long work belongs on a queue.
 */
@Injectable()
export class TimeoutInterceptor implements NestInterceptor {
  constructor(private readonly milliseconds = 30_000) {}

  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      timeout(this.milliseconds),
      catchError((error) =>
        throwError(() =>
          error instanceof TimeoutError
            ? new RequestTimeoutException('The request took too long and was cancelled.')
            : error,
        ),
      ),
    );
  }
}

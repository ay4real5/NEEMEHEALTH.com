import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Request, Response } from 'express';
import type { ApiError, AuthenticatedUser } from '@alora/shared';
import { AuditService } from '../services/audit.service';

/**
 * Single exit point for errors.
 *
 * Two responsibilities beyond formatting:
 *  - Database errors are translated rather than forwarded. A raw Prisma error
 *    names tables, columns, and constraint values - which for a unique-email
 *    violation means leaking whether an account exists.
 *  - 403s are audited. A denied attempt to open a chart is exactly the signal
 *    an access review looks for, and it is invisible if only successes are
 *    recorded.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  constructor(private readonly audit: AuditService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request & { correlationId?: string }>();

    const { status, code, message, details } = this.translate(exception);

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        `${request.method} ${request.originalUrl.split('?')[0]} - ${message}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    if (status === HttpStatus.FORBIDDEN || status === HttpStatus.UNAUTHORIZED) {
      const user = (request as Request & { user?: AuthenticatedUser }).user;
      if (user?.agencyId) {
        this.audit.recordAsync({
          agencyId: user.agencyId,
          userId: user.id,
          action: 'ACCESS_DENIED',
          resourceType: request.route?.path,
          details: { method: request.method, path: request.originalUrl.split('?')[0], code },
          ipAddress: request.ip,
          userAgent: request.headers['user-agent'],
          correlationId: request.correlationId,
        });
      }
    }

    const body: ApiError = {
      success: false,
      error: { code, message, ...(details ? { details } : {}) },
      correlationId: request.correlationId ?? '',
      timestamp: new Date().toISOString(),
    };

    response.status(status).json(body);
  }

  private translate(exception: unknown): {
    status: number;
    code: string;
    message: string;
    details?: Record<string, string[]>;
  } {
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const response = exception.getResponse();

      if (typeof response === 'object' && response !== null) {
        const r = response as { message?: string | string[]; error?: string };
        // class-validator returns an array of messages; group them for the client.
        if (Array.isArray(r.message)) {
          return {
            status,
            code: 'VALIDATION_ERROR',
            message: 'The request failed validation.',
            details: { _errors: r.message },
          };
        }
        return {
          status,
          code: this.codeForStatus(status),
          message: r.message ?? exception.message,
        };
      }
      return { status, code: this.codeForStatus(status), message: exception.message };
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      return this.translatePrisma(exception);
    }

    if (exception instanceof Prisma.PrismaClientValidationError) {
      // The message embeds the query and its arguments - never forward it.
      return {
        status: HttpStatus.BAD_REQUEST,
        code: 'INVALID_REQUEST',
        message: 'The request could not be processed.',
      };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred.',
    };
  }

  private translatePrisma(error: Prisma.PrismaClientKnownRequestError): {
    status: number;
    code: string;
    message: string;
  } {
    switch (error.code) {
      case 'P2002':
        // Do not echo the conflicting field: on login or registration that
        // discloses whether an account exists.
        return {
          status: HttpStatus.CONFLICT,
          code: 'DUPLICATE_RECORD',
          message: 'A record with these details already exists.',
        };
      case 'P2003':
        return {
          status: HttpStatus.BAD_REQUEST,
          code: 'INVALID_REFERENCE',
          message: 'A referenced record does not exist.',
        };
      case 'P2025':
        return {
          status: HttpStatus.NOT_FOUND,
          code: 'NOT_FOUND',
          message: 'The requested record was not found.',
        };
      case 'P2034':
        return {
          status: HttpStatus.CONFLICT,
          code: 'WRITE_CONFLICT',
          message: 'The record was modified concurrently. Please retry.',
        };
      default:
        this.logger.error(`Unhandled Prisma error ${error.code}: ${error.message}`);
        return {
          status: HttpStatus.INTERNAL_SERVER_ERROR,
          code: 'DATABASE_ERROR',
          message: 'A database error occurred.',
        };
    }
  }

  private codeForStatus(status: number): string {
    const map: Record<number, string> = {
      400: 'BAD_REQUEST',
      401: 'UNAUTHORIZED',
      403: 'FORBIDDEN',
      404: 'NOT_FOUND',
      409: 'CONFLICT',
      422: 'UNPROCESSABLE',
      429: 'RATE_LIMITED',
      500: 'INTERNAL_ERROR',
      503: 'SERVICE_UNAVAILABLE',
    };
    return map[status] ?? 'ERROR';
  }
}

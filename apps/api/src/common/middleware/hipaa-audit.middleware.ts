import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { AUDIT_REDACTED_FIELDS, redactSensitive } from '@alora/shared';

/**
 * Request logging with PHI stripped.
 *
 * A conventional HTTP access log is a compliance problem in this system: URLs
 * carry patient ids, bodies carry clinical narrative, and logs are routinely
 * shipped to third-party aggregators that are not covered by a BAA. So the
 * body is redacted, the query string is dropped, and free-text is never logged.
 *
 * The structured audit trail (AuditService) is the record of who touched what.
 * This is only for operational debugging.
 */
@Injectable()
export class HipaaAuditMiddleware implements NestMiddleware {
  private readonly logger = new Logger('HTTP');

  use(req: Request, res: Response, next: NextFunction): void {
    const start = Date.now();
    const { method, originalUrl } = req;
    const correlationId = (req as Request & { correlationId?: string }).correlationId;

    res.on('finish', () => {
      const duration = Date.now() - start;
      const { statusCode } = res;

      // Strip the query string: it routinely carries patient names in search.
      const path = originalUrl.split('?')[0];
      const line = `${method} ${path} ${statusCode} ${duration}ms [${correlationId ?? '-'}]`;

      if (statusCode >= 500) {
        this.logger.error(line);
      } else if (statusCode >= 400) {
        // 4xx bodies are the useful ones for debugging a client, and are
        // redacted before they reach the log.
        const body = redactSensitive(req.body ?? {}, AUDIT_REDACTED_FIELDS);
        this.logger.warn(`${line} ${JSON.stringify(body).slice(0, 500)}`);
      } else if (duration > 2000) {
        this.logger.warn(`${line} SLOW`);
      } else {
        this.logger.log(line);
      }
    });

    next();
  }
}

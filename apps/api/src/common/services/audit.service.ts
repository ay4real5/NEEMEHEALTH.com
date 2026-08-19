import { Injectable, Logger } from '@nestjs/common';
import { AUDIT_REDACTED_FIELDS, redactSensitive, type AuditAction } from '@alora/shared';
import { PrismaService } from './prisma.service';

export interface AuditEntryInput {
  agencyId: string;
  userId?: string | null;
  action: AuditAction | string;
  resourceType?: string | null;
  resourceId?: string | null;
  details?: Record<string, unknown> | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  correlationId?: string | null;
}

/**
 * HIPAA audit trail (45 CFR 164.312(b)).
 *
 * Design rules:
 *  - Append-only. Nothing here is ever updated or deleted inside the six-year
 *    retention window; a correction is a new entry.
 *  - Reads are logged, not just writes. "Who opened this chart" is the question
 *    a breach investigation actually asks.
 *  - `details` is redacted before it is written. The log records that PHI was
 *    accessed, never the PHI itself - otherwise the audit table becomes the
 *    largest unprotected copy of the chart in the system.
 *  - A logging failure must never fail the request. It is logged loudly and
 *    surfaced through monitoring instead.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(entry: AuditEntryInput): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          agencyId: entry.agencyId,
          userId: entry.userId ?? null,
          action: entry.action,
          resourceType: entry.resourceType ?? null,
          resourceId: entry.resourceId ?? null,
          details: entry.details
            ? (redactSensitive(entry.details, AUDIT_REDACTED_FIELDS) as object)
            : undefined,
          ipAddress: entry.ipAddress ?? null,
          userAgent: entry.userAgent ?? null,
          correlationId: entry.correlationId ?? null,
        },
      });
    } catch (error) {
      // Deliberately swallowed: an unavailable audit table must not block
      // clinical work. It is an alerting condition, not a request failure.
      this.logger.error(
        `Failed to write audit entry (${entry.action}): ${(error as Error).message}`,
      );
    }
  }

  /** Fire-and-forget variant for hot paths that must not await the write. */
  recordAsync(entry: AuditEntryInput): void {
    void this.record(entry);
  }

  async findForResource(
    agencyId: string,
    resourceType: string,
    resourceId: string,
    limit = 100,
  ) {
    return this.prisma.auditLog.findMany({
      where: { agencyId, resourceType, resourceId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  async findForUser(agencyId: string, userId: string, from: Date, to: Date, limit = 500) {
    return this.prisma.auditLog.findMany({
      where: { agencyId, userId, createdAt: { gte: from, lte: to } },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  /**
   * "Who accessed this patient's record, and when" - the accounting of
   * disclosures a patient can request under 164.528.
   */
  async accessHistoryForPatient(agencyId: string, patientId: string, from: Date, to: Date) {
    return this.prisma.auditLog.findMany({
      where: {
        agencyId,
        createdAt: { gte: from, lte: to },
        OR: [
          { resourceType: 'patients', resourceId: patientId },
          { details: { path: ['patientId'], equals: patientId } },
        ],
      },
      orderBy: { createdAt: 'desc' },
    });
  }
}

import { Injectable } from '@nestjs/common';
import { AUDIT_ACTIONS, HIGH_RISK_AUDIT_ACTIONS } from '@alora/shared';
import { AuditService } from '../../common/services/audit.service';
import { PrismaService } from '../../common/services/prisma.service';
import { CredentialsService } from '../staff/credentials.service';

/**
 * Compliance oversight: the questions a surveyor or an OCR investigator asks.
 *
 * Nothing here is a new source of truth - it reads the audit trail, credential
 * records, and EVV exceptions that the rest of the system already maintains.
 * That is the point: a compliance view assembled from separate bookkeeping is
 * a view of the bookkeeping, not of what happened.
 */
@Injectable()
export class ComplianceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly credentials: CredentialsService,
    private readonly audit: AuditService,
  ) {}

  /** One screen answering "are we survey-ready today". */
  async overview(agencyId: string) {
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const in30Days = new Date(today);
    in30Days.setUTCDate(in30Days.getUTCDate() + 30);
    const thirtyDaysAgo = new Date(today);
    thirtyDaysAgo.setUTCDate(thirtyDaysAgo.getUTCDate() - 30);

    const [
      expiredCredentials,
      expiringCredentials,
      unresolvedEvvExceptions,
      unsignedNotes,
      expiringCarePlans,
      expiringAuthorizations,
      aggregatorRejections,
    ] = await Promise.all([
      this.prisma.staffCredential.count({
        where: { staffProfile: { agencyId, isActive: true }, expiryDate: { lt: today } },
      }),
      this.prisma.staffCredential.count({
        where: {
          staffProfile: { agencyId, isActive: true },
          expiryDate: { gte: today, lte: in30Days },
        },
      }),
      this.prisma.evvRecord.count({ where: { agencyId, status: 'exception' } }),
      this.prisma.visitNote.count({
        where: { signedAt: null, visit: { agencyId, status: 'completed' } },
      }),
      this.prisma.carePlan.count({
        where: {
          patient: { agencyId, status: 'active' },
          status: 'signed',
          certificationPeriodEnd: { gte: today, lte: in30Days },
        },
      }),
      this.prisma.authorization.count({
        where: { patient: { agencyId }, status: 'active', endDate: { gte: today, lte: in30Days } },
      }),
      this.prisma.evvRecord.count({ where: { agencyId, aggregatorStatus: 'rejected' } }),
    ]);

    const findings = [
      {
        area: 'Staff credentials',
        severity: expiredCredentials > 0 ? 'critical' : expiringCredentials > 0 ? 'warning' : 'ok',
        message:
          expiredCredentials > 0
            ? `${expiredCredentials} credential(s) have expired. Affected clinicians cannot be scheduled.`
            : expiringCredentials > 0
              ? `${expiringCredentials} credential(s) expire within 30 days.`
              : 'All credentials current.',
        count: expiredCredentials || expiringCredentials,
      },
      {
        area: 'Clinical documentation',
        severity: unsignedNotes > 0 ? 'critical' : 'ok',
        // Unsigned notes on completed visits are the most common recoupment
        // finding: the service is undocumented until a clinician attests.
        message:
          unsignedNotes > 0
            ? `${unsignedNotes} completed visit(s) have an unsigned note. These are not billable.`
            : 'All completed visits have signed documentation.',
        count: unsignedNotes,
      },
      {
        area: 'EVV',
        severity: unresolvedEvvExceptions > 0 ? 'warning' : 'ok',
        message:
          unresolvedEvvExceptions > 0
            ? `${unresolvedEvvExceptions} EVV record(s) have unresolved exceptions.`
            : 'No outstanding EVV exceptions.',
        count: unresolvedEvvExceptions,
      },
      {
        area: 'EVV state submission',
        severity: aggregatorRejections > 0 ? 'critical' : 'ok',
        message:
          aggregatorRejections > 0
            ? `${aggregatorRejections} EVV record(s) were rejected by the state aggregator.`
            : 'All EVV records accepted by the state aggregator.',
        count: aggregatorRejections,
      },
      {
        area: 'Plans of care',
        severity: expiringCarePlans > 0 ? 'warning' : 'ok',
        message:
          expiringCarePlans > 0
            ? `${expiringCarePlans} certification period(s) end within 30 days and need recertification.`
            : 'No certification periods expiring soon.',
        count: expiringCarePlans,
      },
      {
        area: 'Authorizations',
        severity: expiringAuthorizations > 0 ? 'warning' : 'ok',
        message:
          expiringAuthorizations > 0
            ? `${expiringAuthorizations} authorization(s) expire within 30 days.`
            : 'No authorizations expiring soon.',
        count: expiringAuthorizations,
      },
    ];

    return {
      generatedAt: new Date().toISOString(),
      isSurveyReady: findings.every((f) => f.severity !== 'critical'),
      findings,
    };
  }

  /**
   * Accounting of disclosures: who accessed a patient's record and when.
   * A patient can request this under 45 CFR 164.528.
   */
  async patientAccessHistory(agencyId: string, patientId: string, from: Date, to: Date, userId: string) {
    const entries = await this.audit.accessHistoryForPatient(agencyId, patientId, from, to);

    // Reading the audit log is itself auditable - otherwise the one action
    // nobody can review is review of the log.
    await this.audit.record({
      agencyId,
      userId,
      action: AUDIT_ACTIONS.VIEW_AUDIT_LOG,
      resourceType: 'patients',
      resourceId: patientId,
      details: { entryCount: entries.length },
    });

    const userIds = [...new Set(entries.map((e) => e.userId).filter(Boolean))] as string[];
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, firstName: true, lastName: true, role: true },
    });
    const byId = new Map(users.map((u) => [u.id, u]));

    return entries.map((entry) => ({
      at: entry.createdAt,
      action: entry.action,
      by: entry.userId
        ? {
            name: `${byId.get(entry.userId)?.firstName ?? ''} ${byId.get(entry.userId)?.lastName ?? ''}`.trim(),
            role: byId.get(entry.userId)?.role,
          }
        : null,
      ipAddress: entry.ipAddress,
    }));
  }

  /** High-risk activity: exports, bulk updates, role changes, log reads. */
  async highRiskActivity(agencyId: string, from: Date, to: Date, userId: string) {
    const entries = await this.prisma.auditLog.findMany({
      where: {
        agencyId,
        createdAt: { gte: from, lte: to },
        action: { in: HIGH_RISK_AUDIT_ACTIONS },
      },
      orderBy: { createdAt: 'desc' },
      take: 1000,
    });

    await this.audit.record({
      agencyId,
      userId,
      action: AUDIT_ACTIONS.VIEW_AUDIT_LOG,
      details: { scope: 'high_risk', entryCount: entries.length },
    });

    return entries.map((e) => ({
      ...e,
      // BigInt does not survive JSON serialisation.
      id: e.id.toString(),
    }));
  }
}

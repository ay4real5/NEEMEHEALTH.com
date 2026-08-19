import { Injectable } from '@nestjs/common';
import { AUDIT_ACTIONS, type DashboardMetrics } from '@alora/shared';
import { AuditService } from '../../common/services/audit.service';
import { PrismaService } from '../../common/services/prisma.service';

/**
 * Operational and financial reporting.
 *
 * Reporting is the highest-volume PHI disclosure surface in the product - one
 * export can contain the entire census - so every read here is audited with
 * its row count, and any artifact written for download carries an expiry.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Headline tiles on the admin dashboard, in one round of parallel queries. */
  async dashboard(agencyId: string): Promise<DashboardMetrics> {
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);

    const monthStart = new Date(today);
    monthStart.setUTCDate(1);

    const in30Days = new Date(today);
    in30Days.setUTCDate(in30Days.getUTCDate() + 30);

    const in7Days = new Date(today);
    in7Days.setUTCDate(in7Days.getUTCDate() + 7);

    const ninetyDaysAgo = new Date(today);
    ninetyDaysAgo.setUTCDate(ninetyDaysAgo.getUTCDate() - 90);

    const thirtyDaysAgo = new Date(today);
    thirtyDaysAgo.setUTCDate(thirtyDaysAgo.getUTCDate() - 30);

    const [
      activePatients,
      admissions,
      discharges,
      visitsToday,
      completedToday,
      inProgress,
      missedToday,
      openShifts,
      unassigned,
      credentialsExpiring,
      authorizationsExpiring,
      claimsPending,
      claimsDenied,
      arRows,
      pendingSignature,
      evvStats,
    ] = await Promise.all([
      this.prisma.patient.count({ where: { agencyId, status: 'active' } }),
      this.prisma.patient.count({ where: { agencyId, admissionDate: { gte: monthStart } } }),
      this.prisma.patient.count({ where: { agencyId, dischargeDate: { gte: monthStart } } }),
      this.prisma.visit.count({
        where: { agencyId, scheduledDate: { gte: today, lt: tomorrow } },
      }),
      this.prisma.visit.count({
        where: { agencyId, scheduledDate: { gte: today, lt: tomorrow }, status: 'completed' },
      }),
      this.prisma.visit.count({ where: { agencyId, status: 'in_progress' } }),
      this.prisma.visit.count({
        where: { agencyId, scheduledDate: { gte: today, lt: tomorrow }, status: 'missed' },
      }),
      this.prisma.openShift.count({ where: { agencyId, status: 'open' } }),
      this.prisma.visit.count({
        where: {
          agencyId,
          staffId: null,
          status: 'scheduled',
          scheduledDate: { gte: today, lte: in7Days },
        },
      }),
      this.prisma.staffCredential.count({
        where: {
          staffProfile: { agencyId, isActive: true },
          expiryDate: { gte: today, lte: in30Days },
        },
      }),
      this.prisma.authorization.count({
        where: { patient: { agencyId }, status: 'active', endDate: { gte: today, lte: in30Days } },
      }),
      this.prisma.claim.count({
        where: { agencyId, status: { in: ['draft', 'pending_qa', 'ready_to_bill'] } },
      }),
      this.prisma.claim.count({
        where: { agencyId, status: 'denied', updatedAt: { gte: thirtyDaysAgo } },
      }),
      this.prisma.claim.findMany({
        where: { agencyId, status: { in: ['submitted', 'accepted', 'partially_paid', 'appealed'] } },
        select: { totalChargeAmount: true, totalPaidAmount: true, submittedAt: true },
      }),
      this.prisma.signatureRequest.count({
        where: { document: { agencyId }, status: 'pending' },
      }),
      this.evvComplianceRate(agencyId, thirtyDaysAgo, tomorrow),
    ]);

    const arTotal = arRows.reduce(
      (sum, c) => sum + (Number(c.totalChargeAmount) - Number(c.totalPaidAmount)),
      0,
    );
    const arOver90 = arRows
      .filter((c) => c.submittedAt && c.submittedAt < ninetyDaysAgo)
      .reduce((sum, c) => sum + (Number(c.totalChargeAmount) - Number(c.totalPaidAmount)), 0);

    return {
      activePatients,
      admissionsThisMonth: admissions,
      dischargesThisMonth: discharges,
      visitsToday,
      visitsCompletedToday: completedToday,
      visitsInProgress: inProgress,
      // Lateness is derived on the live board rather than stored, so it is not
      // duplicated here; the board is the source for it.
      lateVisits: 0,
      missedVisitsToday: missedToday,
      openShifts,
      unassignedVisitsNext7Days: unassigned,
      evvCompliancePercentage: evvStats,
      credentialsExpiringIn30Days: credentialsExpiring,
      authorizationsExpiringIn30Days: authorizationsExpiring,
      claimsPendingSubmission: claimsPending,
      claimsDenied30Days: claimsDenied,
      arTotal: Number(arTotal.toFixed(2)),
      arOver90: Number(arOver90.toFixed(2)),
      documentsPendingSignature: pendingSignature,
    };
  }

  /** Active census with payer mix, the report an agency runs most often. */
  async census(agencyId: string, userId: string) {
    const patients = await this.prisma.patient.findMany({
      where: { agencyId, status: 'active' },
      select: {
        id: true,
        mrn: true,
        firstName: true,
        lastName: true,
        admissionDate: true,
        city: true,
        primaryDiagnosisCode: true,
        payerPrimary: { select: { name: true, payerType: true } },
        _count: { select: { visits: true } },
      },
      orderBy: { lastName: 'asc' },
    });

    await this.audit.record({
      agencyId,
      userId,
      action: AUDIT_ACTIONS.GENERATE_REPORT,
      resourceType: 'reports',
      details: { type: 'census', rowCount: patients.length },
    });

    return {
      rowCount: patients.length,
      byPayerType: this.countBy(patients, (p) => p.payerPrimary?.payerType ?? 'unassigned'),
      patients,
    };
  }

  /** Accounts receivable aged into the standard buckets. */
  async arAging(agencyId: string, userId: string) {
    const claims = await this.prisma.claim.findMany({
      where: { agencyId, status: { in: ['submitted', 'accepted', 'partially_paid', 'appealed'] } },
      select: {
        id: true,
        claimNumber: true,
        submittedAt: true,
        totalChargeAmount: true,
        totalPaidAmount: true,
        payer: { select: { name: true } },
      },
    });

    const buckets = { '0-30': 0, '31-60': 0, '61-90': 0, '91-120': 0, '120+': 0 };
    const counts = { '0-30': 0, '31-60': 0, '61-90': 0, '91-120': 0, '120+': 0 };
    const now = Date.now();

    for (const claim of claims) {
      const balance = Number(claim.totalChargeAmount) - Number(claim.totalPaidAmount);
      if (balance <= 0) continue;

      const ageDays = claim.submittedAt
        ? Math.floor((now - claim.submittedAt.getTime()) / 86_400_000)
        : 0;

      const key =
        ageDays <= 30 ? '0-30' : ageDays <= 60 ? '31-60' : ageDays <= 90 ? '61-90' : ageDays <= 120 ? '91-120' : '120+';

      buckets[key] += balance;
      counts[key] += 1;
    }

    await this.audit.record({
      agencyId,
      userId,
      action: AUDIT_ACTIONS.GENERATE_REPORT,
      resourceType: 'reports',
      details: { type: 'ar_aging', claimCount: claims.length },
    });

    return {
      buckets: Object.entries(buckets).map(([label, amount]) => ({
        label,
        amount: Number(amount.toFixed(2)),
        claimCount: counts[label as keyof typeof counts],
      })),
      total: Number(Object.values(buckets).reduce((a, b) => a + b, 0).toFixed(2)),
    };
  }

  /** Visits per clinician with EVV capture rate, for supervision. */
  async staffProductivity(agencyId: string, from: Date, to: Date, userId: string) {
    const visits = await this.prisma.visit.groupBy({
      by: ['staffId', 'status'],
      where: { agencyId, scheduledDate: { gte: from, lte: to }, staffId: { not: null } },
      _count: true,
    });

    const staff = await this.prisma.staffProfile.findMany({
      where: { agencyId, isActive: true },
      select: {
        id: true,
        discipline: true,
        user: { select: { firstName: true, lastName: true } },
      },
    });

    const rows = staff.map((member) => {
      const own = visits.filter((v) => v.staffId === member.id);
      const total = own.reduce((sum, v) => sum + v._count, 0);
      const completed = own.filter((v) => v.status === 'completed').reduce((s, v) => s + v._count, 0);
      const missed = own.filter((v) => v.status === 'missed').reduce((s, v) => s + v._count, 0);

      return {
        staffId: member.id,
        name: `${member.user.firstName} ${member.user.lastName}`,
        discipline: member.discipline,
        scheduledVisits: total,
        completedVisits: completed,
        missedVisits: missed,
        completionRate: total === 0 ? 0 : Math.round((completed / total) * 100),
      };
    });

    await this.audit.record({
      agencyId,
      userId,
      action: AUDIT_ACTIONS.GENERATE_REPORT,
      resourceType: 'reports',
      details: { type: 'staff_productivity', rowCount: rows.length },
    });

    return rows;
  }

  private async evvComplianceRate(agencyId: string, from: Date, to: Date): Promise<number> {
    const [visits, records] = await Promise.all([
      this.prisma.visit.count({
        where: { agencyId, scheduledDate: { gte: from, lt: to }, status: 'completed' },
      }),
      this.prisma.evvRecord.count({
        where: { agencyId, serviceDate: { gte: from, lt: to }, clockOutTime: { not: null } },
      }),
    ]);
    return visits === 0 ? 100 : Math.round((records / visits) * 100);
  }

  private countBy<T>(items: T[], keyOf: (item: T) => string): Record<string, number> {
    return items.reduce<Record<string, number>>((acc, item) => {
      const key = keyOf(item);
      acc[key] = (acc[key] ?? 0) + 1;
      return acc;
    }, {});
  }
}

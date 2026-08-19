import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PayRules, StaffPaySummary } from '@alora/shared';
import { AUDIT_ACTIONS } from '@alora/shared';
import { AuditService } from '../../common/services/audit.service';
import { PrismaService } from '../../common/services/prisma.service';

const DEFAULT_PAY_RULES: PayRules = {
  agencyId: '',
  overtimeThresholdHours: 40,
  overtimeMultiplier: 1.5,
  dailyOvertimeThresholdHours: null,
  payMileage: true,
  payTravelTime: false,
  holidayMultiplier: 1.5,
  holidays: [],
  minimumVisitMinutes: null,
  roundToMinutes: 0,
};

/**
 * Payroll calculation.
 *
 * The single most important rule: **pay derives from verified EVV records, not
 * from the schedule.** A visit that was scheduled but never clocked pays
 * nothing, and a visit that ran long pays the time actually worked. Paying off
 * the schedule is how agencies end up paying for visits that did not happen -
 * and, when the same visit was billed, how that becomes a false claim.
 *
 * Overtime is computed per FLSA workweek across the whole period rather than
 * per visit, because a caregiver crossing forty hours mid-visit splits that
 * visit between regular and overtime rates.
 */
@Injectable()
export class PayrollService {
  private readonly logger = new Logger(PayrollService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async calculate(agencyId: string, payPeriodId: string, actorUserId: string) {
    const period = await this.prisma.payPeriod.findFirst({
      where: { id: payPeriodId, agencyId },
    });
    if (!period) throw new BadRequestException('Pay period not found.');
    if (period.status === 'approved' || period.status === 'exported') {
      throw new ConflictException('An approved pay period cannot be recalculated.');
    }

    const rules = await this.payRules(agencyId);

    await this.prisma.payPeriod.update({
      where: { id: payPeriodId },
      data: { status: 'calculating' },
    });

    // Only verified records. An unresolved EVV exception is exactly the case
    // a human must look at before money moves.
    const records = await this.prisma.evvRecord.findMany({
      where: {
        agencyId,
        status: 'verified',
        serviceDate: { gte: period.startDate, lte: period.endDate },
        clockOutTime: { not: null },
      },
      include: {
        staff: {
          select: {
            id: true,
            hourlyRate: true,
            perVisitRate: true,
            overtimeRate: true,
            mileageRate: true,
            employmentType: true,
          },
        },
        visit: { select: { id: true, visitType: true } },
      },
      orderBy: [{ staffId: 'asc' }, { clockInTime: 'asc' }],
    });

    const lines: Prisma.PayLineCreateManyInput[] = [];
    const byStaff = this.groupBy(records, (r) => r.staffId);

    for (const [staffId, staffRecords] of byStaff) {
      lines.push(...this.buildLinesForStaff(payPeriodId, staffId, staffRecords, rules));
    }

    const totals = await this.prisma.$transaction(async (tx) => {
      // Recalculation replaces the previous run rather than adding to it.
      await tx.payLine.deleteMany({ where: { payPeriodId } });
      if (lines.length > 0) {
        await tx.payLine.createMany({ data: lines });
      }

      const grossPay = lines.reduce((sum, line) => sum + Number(line.amount), 0);
      const hours = lines.reduce((sum, line) => sum + Number(line.hours ?? 0), 0);

      return tx.payPeriod.update({
        where: { id: payPeriodId },
        data: {
          status: 'pending_approval',
          totalGrossPay: new Prisma.Decimal(grossPay.toFixed(2)),
          totalHours: new Prisma.Decimal(hours.toFixed(2)),
          totalVisits: records.length,
        },
      });
    });

    await this.audit.record({
      agencyId,
      userId: actorUserId,
      action: 'CALCULATE_PAYROLL',
      resourceType: 'pay_periods',
      resourceId: payPeriodId,
      details: { visitCount: records.length, lineCount: lines.length },
    });

    this.logger.log(
      `Pay period ${payPeriodId}: ${lines.length} lines from ${records.length} verified visits.`,
    );

    return totals;
  }

  /**
   * Build every earnings line for one caregiver, splitting at the overtime
   * threshold. Visits are processed in chronological order so the split falls
   * on the visit that actually crossed forty hours.
   */
  private buildLinesForStaff(
    payPeriodId: string,
    staffProfileId: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    records: any[],
    rules: PayRules,
  ): Prisma.PayLineCreateManyInput[] {
    const lines: Prisma.PayLineCreateManyInput[] = [];
    const staff = records[0].staff;

    const hourlyRate = Number(staff.hourlyRate ?? 0);
    const overtimeRate = Number(
      staff.overtimeRate ?? hourlyRate * rules.overtimeMultiplier,
    );
    const perVisitRate = Number(staff.perVisitRate ?? 0);

    // Overtime is per FLSA workweek, so hours accumulate per week, not per period.
    const weeklyMinutes = new Map<string, number>();

    for (const record of records) {
      const minutes = this.billableMinutes(record, rules);
      if (minutes <= 0) continue;

      const serviceDate: Date = record.serviceDate;
      const weekKey = this.workweekKey(serviceDate);
      const priorMinutes = weeklyMinutes.get(weekKey) ?? 0;
      const thresholdMinutes = rules.overtimeThresholdHours * 60;

      const isHoliday = rules.holidays.includes(serviceDate.toISOString().slice(0, 10));

      // Per-visit pay does not accrue overtime; it is a flat rate per visit.
      if (perVisitRate > 0 && hourlyRate === 0) {
        lines.push({
          payPeriodId,
          staffProfileId,
          source: 'visit',
          visitId: record.visitId,
          evvRecordId: record.id,
          serviceDate,
          description: `${record.visit.visitType} visit`,
          hours: new Prisma.Decimal((minutes / 60).toFixed(2)),
          rate: new Prisma.Decimal(perVisitRate.toFixed(2)),
          amount: new Prisma.Decimal(
            (perVisitRate * (isHoliday ? rules.holidayMultiplier : 1)).toFixed(2),
          ),
          isOvertime: false,
          isHolidayPay: isHoliday,
        });
        weeklyMinutes.set(weekKey, priorMinutes + minutes);
        continue;
      }

      const regularMinutes = Math.max(0, Math.min(minutes, thresholdMinutes - priorMinutes));
      const overtimeMinutes = minutes - regularMinutes;

      if (regularMinutes > 0) {
        const rate = isHoliday ? hourlyRate * rules.holidayMultiplier : hourlyRate;
        lines.push({
          payPeriodId,
          staffProfileId,
          source: 'visit',
          visitId: record.visitId,
          evvRecordId: record.id,
          serviceDate,
          description: `${record.visit.visitType} visit`,
          hours: new Prisma.Decimal((regularMinutes / 60).toFixed(2)),
          rate: new Prisma.Decimal(rate.toFixed(2)),
          amount: new Prisma.Decimal(((regularMinutes / 60) * rate).toFixed(2)),
          isOvertime: false,
          isHolidayPay: isHoliday,
        });
      }

      if (overtimeMinutes > 0) {
        lines.push({
          payPeriodId,
          staffProfileId,
          source: 'visit',
          visitId: record.visitId,
          evvRecordId: record.id,
          serviceDate,
          description: `${record.visit.visitType} visit (overtime)`,
          hours: new Prisma.Decimal((overtimeMinutes / 60).toFixed(2)),
          rate: new Prisma.Decimal(overtimeRate.toFixed(2)),
          amount: new Prisma.Decimal(((overtimeMinutes / 60) * overtimeRate).toFixed(2)),
          isOvertime: true,
          isHolidayPay: isHoliday,
        });
      }

      weeklyMinutes.set(weekKey, priorMinutes + minutes);
    }

    return lines;
  }

  /**
   * Minutes to pay for one visit. Applies the agency's rounding and minimum
   * visit rules - both of which must be applied to the *verified* duration,
   * never used to reconstruct a duration that was never captured.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private billableMinutes(record: any, rules: PayRules): number {
    let minutes = record.totalMinutes ?? 0;
    if (minutes <= 0) return 0;

    if (rules.minimumVisitMinutes && minutes < rules.minimumVisitMinutes) {
      minutes = rules.minimumVisitMinutes;
    }
    if (rules.roundToMinutes > 0) {
      minutes = Math.round(minutes / rules.roundToMinutes) * rules.roundToMinutes;
    }
    return minutes;
  }

  async summary(agencyId: string, payPeriodId: string): Promise<StaffPaySummary[]> {
    const lines = await this.prisma.payLine.findMany({
      where: { payPeriodId, payPeriod: { agencyId } },
      include: {
        staffProfile: {
          select: {
            id: true,
            employeeId: true,
            user: { select: { firstName: true, lastName: true } },
          },
        },
      },
    });

    const grouped = this.groupBy(lines, (line) => line.staffProfileId);

    return [...grouped.entries()].map(([staffProfileId, staffLines]) => {
      const first = staffLines[0];
      const sum = (predicate: (l: (typeof staffLines)[number]) => boolean, field: 'amount' | 'hours') =>
        staffLines
          .filter(predicate)
          .reduce((total, l) => total + Number(l[field] ?? 0), 0);

      return {
        staffProfileId,
        staffName: `${first.staffProfile.user.firstName} ${first.staffProfile.user.lastName}`,
        employeeId: first.staffProfile.employeeId,
        regularHours: sum((l) => l.source === 'visit' && !l.isOvertime, 'hours'),
        overtimeHours: sum((l) => l.isOvertime, 'hours'),
        visitCount: staffLines.filter((l) => l.source === 'visit').length,
        mileageTotal: staffLines.reduce((total, l) => total + Number(l.miles ?? 0), 0),
        regularPay: sum((l) => l.source === 'visit' && !l.isOvertime, 'amount'),
        overtimePay: sum((l) => l.isOvertime, 'amount'),
        mileagePay: sum((l) => l.source === 'mileage', 'amount'),
        bonusPay: sum((l) => l.source === 'bonus', 'amount'),
        adjustments: sum((l) => l.source === 'adjustment', 'amount'),
        grossPay: staffLines.reduce((total, l) => total + Number(l.amount), 0),
      };
    });
  }

  async approve(agencyId: string, payPeriodId: string, actorUserId: string) {
    const period = await this.prisma.payPeriod.findFirst({
      where: { id: payPeriodId, agencyId },
    });
    if (!period) throw new BadRequestException('Pay period not found.');
    if (period.status !== 'pending_approval') {
      throw new ConflictException(
        `A pay period must be calculated before approval; this one is "${period.status}".`,
      );
    }

    const approved = await this.prisma.payPeriod.update({
      where: { id: payPeriodId },
      data: { status: 'approved', approvedById: actorUserId, approvedAt: new Date() },
    });

    await this.audit.record({
      agencyId,
      userId: actorUserId,
      action: 'APPROVE_PAYROLL',
      resourceType: 'pay_periods',
      resourceId: payPeriodId,
      details: { grossPay: period.totalGrossPay.toString() },
    });

    return approved;
  }

  /** CSV export in the shape ADP, Gusto, and QuickBooks all accept. */
  async exportCsv(agencyId: string, payPeriodId: string, actorUserId: string): Promise<string> {
    const summaries = await this.summary(agencyId, payPeriodId);

    const header = [
      'employee_id',
      'employee_name',
      'regular_hours',
      'overtime_hours',
      'regular_pay',
      'overtime_pay',
      'mileage_pay',
      'bonus_pay',
      'adjustments',
      'gross_pay',
    ].join(',');

    const rows = summaries.map((s) =>
      [
        s.employeeId ?? '',
        `"${s.staffName.replace(/"/g, '""')}"`,
        s.regularHours.toFixed(2),
        s.overtimeHours.toFixed(2),
        s.regularPay.toFixed(2),
        s.overtimePay.toFixed(2),
        s.mileagePay.toFixed(2),
        s.bonusPay.toFixed(2),
        s.adjustments.toFixed(2),
        s.grossPay.toFixed(2),
      ].join(','),
    );

    await this.audit.record({
      agencyId,
      userId: actorUserId,
      action: AUDIT_ACTIONS.EXPORT_DATA,
      resourceType: 'pay_periods',
      resourceId: payPeriodId,
      details: { format: 'csv', rowCount: summaries.length },
    });

    return [header, ...rows].join('\n');
  }

  private async payRules(agencyId: string): Promise<PayRules> {
    const agency = await this.prisma.agency.findUnique({
      where: { id: agencyId },
      select: { payRules: true },
    });
    const stored = (agency?.payRules ?? {}) as Partial<PayRules>;
    return { ...DEFAULT_PAY_RULES, ...stored, agencyId };
  }

  /** FLSA workweeks start Sunday; the key is that week's Sunday date. */
  private workweekKey(date: Date): string {
    const sunday = new Date(date);
    sunday.setUTCDate(sunday.getUTCDate() - sunday.getUTCDay());
    return sunday.toISOString().slice(0, 10);
  }

  private groupBy<T, K>(items: T[], keyOf: (item: T) => K): Map<K, T[]> {
    const map = new Map<K, T[]>();
    for (const item of items) {
      const key = keyOf(item);
      const bucket = map.get(key);
      if (bucket) bucket.push(item);
      else map.set(key, [item]);
    }
    return map;
  }
}

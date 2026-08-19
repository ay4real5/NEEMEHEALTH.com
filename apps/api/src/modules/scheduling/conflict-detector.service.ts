import { Injectable } from '@nestjs/common';
import {
  VISIT_TYPE_DISCIPLINES,
  estimateTravelMinutes,
  timeRangesOverlap,
  timeToMinutes,
  type ConflictCheckResult,
  type ScheduleConflict,
  type VisitType,
} from '@alora/shared';
import { PrismaService } from '../../common/services/prisma.service';

export interface ConflictCheckInput {
  agencyId: string;
  patientId: string;
  staffId?: string | null;
  visitType: string;
  scheduledDate: Date;
  /** Wall-clock `HH:mm` in the agency timezone. */
  startTime: string;
  endTime: string;
  authorizationId?: string | null;
  /** Set when editing, so the visit does not clash with itself. */
  excludeVisitId?: string;
}

/**
 * Pre-assignment checks.
 *
 * Two severities, and the distinction is the point:
 *  - `blocking` means the visit would be unbillable or unsafe - an expired
 *    licence, an exhausted authorisation, a caregiver already in someone
 *    else's home. A supervisor can still override, but the override is
 *    recorded on the visit.
 *  - `warning` means it is legal but worth seeing - tight travel time, an
 *    overtime threshold.
 *
 * Every check runs; the caller gets the full list rather than the first
 * failure, because a scheduler fixing one problem at a time is how a shift
 * takes six attempts to save.
 */
@Injectable()
export class ConflictDetectorService {
  /** Slack allowed on top of estimated drive time before flagging. */
  private static readonly TRAVEL_BUFFER_MINUTES = 10;
  private static readonly OVERTIME_WEEKLY_MINUTES = 40 * 60;

  constructor(private readonly prisma: PrismaService) {}

  async check(input: ConflictCheckInput): Promise<ConflictCheckResult> {
    const conflicts: ScheduleConflict[] = [];

    await Promise.all([
      this.checkAuthorization(input, conflicts),
      input.staffId ? this.checkStaffConflicts(input, input.staffId, conflicts) : Promise.resolve(),
    ]);

    // Ordering makes the UI stable: blocking problems first, then warnings.
    conflicts.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'blocking' ? -1 : 1));

    return {
      hasBlockingConflicts: conflicts.some((c) => c.severity === 'blocking'),
      conflicts,
    };
  }

  private async checkStaffConflicts(
    input: ConflictCheckInput,
    staffId: string,
    conflicts: ScheduleConflict[],
  ): Promise<void> {
    const staff = await this.prisma.staffProfile.findFirst({
      where: { id: staffId, agencyId: input.agencyId },
      include: {
        credentials: true,
        availability: true,
        timeOff: {
          where: {
            status: 'approved',
            startDate: { lte: input.scheduledDate },
            endDate: { gte: input.scheduledDate },
          },
        },
      },
    });

    if (!staff) {
      conflicts.push({
        type: 'discipline_mismatch',
        severity: 'blocking',
        message: 'The selected staff member does not belong to this agency.',
      });
      return;
    }

    if (!staff.isActive || staff.terminationDate) {
      conflicts.push({
        type: 'credential_expired',
        severity: 'blocking',
        message: `${'This staff member'} is no longer active.`,
      });
    }

    this.checkDiscipline(input.visitType, staff.discipline, conflicts);
    this.checkCredentials(staff.credentials, input.scheduledDate, conflicts);
    this.checkTimeOff(staff.timeOff, conflicts);
    this.checkAvailability(staff.availability, input, conflicts);

    await this.checkDoubleBooking(input, staffId, conflicts);
    await this.checkOvertime(input, staffId, staff.employmentType, conflicts);
  }

  private checkDiscipline(
    visitType: string,
    discipline: string,
    conflicts: ScheduleConflict[],
  ): void {
    const allowed = VISIT_TYPE_DISCIPLINES[visitType as VisitType];
    if (allowed && !allowed.includes(discipline as never)) {
      conflicts.push({
        type: 'discipline_mismatch',
        severity: 'blocking',
        message: `A ${visitType.replace(/_/g, ' ')} visit requires ${allowed.join(' or ')}; this staff member is ${discipline}.`,
      });
    }
  }

  /**
   * An expired licence makes the visit unbillable and, for a Medicare survey,
   * a condition-level finding. Checked against the visit date, not today -
   * scheduling six weeks out against a licence that expires in four is the
   * case this catches.
   */
  private checkCredentials(
    credentials: { credentialType: string; credentialName: string; expiryDate: Date | null }[],
    visitDate: Date,
    conflicts: ScheduleConflict[],
  ): void {
    for (const credential of credentials) {
      if (!credential.expiryDate) continue;
      if (credential.expiryDate < visitDate) {
        const isLicence = credential.credentialType === 'license';
        conflicts.push({
          type: 'credential_expired',
          severity: isLicence ? 'blocking' : 'warning',
          message: `${credential.credentialName} expires ${credential.expiryDate.toISOString().slice(0, 10)}, before this visit date.`,
        });
      }
    }
  }

  private checkTimeOff(
    timeOff: { startDate: Date; endDate: Date; type: string }[],
    conflicts: ScheduleConflict[],
  ): void {
    for (const period of timeOff) {
      conflicts.push({
        type: 'time_off',
        severity: 'blocking',
        message: `Approved ${period.type} leave covers this date.`,
      });
    }
  }

  private checkAvailability(
    availability: {
      dayOfWeek: number;
      startTime: Date;
      endTime: Date;
      isAvailable: boolean;
      effectiveDate: Date | null;
      endDate: Date | null;
    }[],
    input: ConflictCheckInput,
    conflicts: ScheduleConflict[],
  ): void {
    // No declared availability means "no constraint recorded", not "never
    // available" - agencies onboard staff before filling this in.
    if (availability.length === 0) return;

    const dayOfWeek = input.scheduledDate.getUTCDay();
    const applicable = availability.filter(
      (a) =>
        a.dayOfWeek === dayOfWeek &&
        a.isAvailable &&
        (!a.effectiveDate || a.effectiveDate <= input.scheduledDate) &&
        (!a.endDate || a.endDate >= input.scheduledDate),
    );

    if (applicable.length === 0) {
      conflicts.push({
        type: 'outside_availability',
        severity: 'warning',
        message: 'This staff member has no declared availability on this weekday.',
      });
      return;
    }

    const covered = applicable.some((window) => {
      const windowStart = this.timeFromDate(window.startTime);
      const windowEnd = this.timeFromDate(window.endTime);
      return (
        timeToMinutes(input.startTime) >= timeToMinutes(windowStart) &&
        timeToMinutes(input.endTime) <= timeToMinutes(windowEnd)
      );
    });

    if (!covered) {
      conflicts.push({
        type: 'outside_availability',
        severity: 'warning',
        message: `${input.startTime}-${input.endTime} falls outside this staff member's declared availability.`,
      });
    }
  }

  /**
   * Overlap against the staff member's other visits that day, plus a travel
   * feasibility check on the visits either side.
   */
  private async checkDoubleBooking(
    input: ConflictCheckInput,
    staffId: string,
    conflicts: ScheduleConflict[],
  ): Promise<void> {
    const sameDayVisits = await this.prisma.visit.findMany({
      where: {
        staffId,
        scheduledDate: input.scheduledDate,
        status: { in: ['scheduled', 'in_progress'] },
        ...(input.excludeVisitId ? { id: { not: input.excludeVisitId } } : {}),
      },
      include: {
        patient: { select: { id: true, latitude: true, longitude: true, lastName: true } },
      },
      orderBy: { scheduledStart: 'asc' },
    });

    for (const visit of sameDayVisits) {
      const otherStart = this.timeFromDate(visit.scheduledStart);
      const otherEnd = this.timeFromDate(visit.scheduledEnd);

      if (timeRangesOverlap(input.startTime, input.endTime, otherStart, otherEnd)) {
        conflicts.push({
          type: 'double_booked',
          severity: 'blocking',
          message: `Already scheduled ${otherStart}-${otherEnd} with another patient.`,
          relatedId: visit.id,
        });
      }
    }

    await this.checkTravelTime(input, sameDayVisits, conflicts);
  }

  private async checkTravelTime(
    input: ConflictCheckInput,
    sameDayVisits: {
      id: string;
      scheduledStart: Date;
      scheduledEnd: Date;
      patient: { latitude: unknown; longitude: unknown };
    }[],
    conflicts: ScheduleConflict[],
  ): Promise<void> {
    const patient = await this.prisma.patient.findUnique({
      where: { id: input.patientId },
      select: { latitude: true, longitude: true },
    });

    const here = this.toGeoPoint(patient?.latitude, patient?.longitude);
    if (!here) return; // Not geocoded yet - travel time is unknowable.

    const newStart = timeToMinutes(input.startTime);
    const newEnd = timeToMinutes(input.endTime);

    for (const visit of sameDayVisits) {
      const there = this.toGeoPoint(visit.patient.latitude, visit.patient.longitude);
      if (!there) continue;

      const otherStart = timeToMinutes(this.timeFromDate(visit.scheduledStart));
      const otherEnd = timeToMinutes(this.timeFromDate(visit.scheduledEnd));

      // Only adjacent visits matter; overlapping ones are already blocking.
      const gapBefore = newStart - otherEnd;
      const gapAfter = otherStart - newEnd;
      const gap = gapBefore >= 0 ? gapBefore : gapAfter >= 0 ? gapAfter : null;
      if (gap === null) continue;

      const travelMinutes = estimateTravelMinutes(here, there);
      if (gap < travelMinutes) {
        conflicts.push({
          type: 'travel_time',
          severity: 'warning',
          message: `Only ${gap} minutes between visits, but the drive is about ${travelMinutes} minutes.`,
          relatedId: visit.id,
          metadata: { gapMinutes: gap, travelMinutes },
        });
      } else if (gap < travelMinutes + ConflictDetectorService.TRAVEL_BUFFER_MINUTES) {
        conflicts.push({
          type: 'travel_time',
          severity: 'warning',
          message: `Tight turnaround: ${gap} minutes for an estimated ${travelMinutes}-minute drive.`,
          relatedId: visit.id,
        });
      }
    }
  }

  /**
   * Authorisation is the check that most often turns into an unpaid visit:
   * the service was delivered, but the payer had already capped the units.
   */
  private async checkAuthorization(
    input: ConflictCheckInput,
    conflicts: ScheduleConflict[],
  ): Promise<void> {
    if (!input.authorizationId) return;

    const auth = await this.prisma.authorization.findUnique({
      where: { id: input.authorizationId },
      include: { payer: { select: { name: true, requiresAuthorization: true } } },
    });

    if (!auth) {
      conflicts.push({
        type: 'authorization_expired',
        severity: 'blocking',
        message: 'The referenced authorization does not exist.',
      });
      return;
    }

    if (input.scheduledDate < auth.startDate || input.scheduledDate > auth.endDate) {
      conflicts.push({
        type: 'authorization_expired',
        severity: 'blocking',
        message: `The authorization covers ${auth.startDate.toISOString().slice(0, 10)} to ${auth.endDate.toISOString().slice(0, 10)}; this visit falls outside it.`,
        relatedId: auth.id,
      });
    }

    if (auth.authorizedVisits !== null && auth.usedVisits >= auth.authorizedVisits) {
      conflicts.push({
        type: 'authorization_exhausted',
        severity: 'blocking',
        message: `All ${auth.authorizedVisits} authorized visits have been used.`,
        relatedId: auth.id,
      });
    } else if (
      auth.authorizedVisits !== null &&
      auth.usedVisits >= auth.authorizedVisits - 2
    ) {
      conflicts.push({
        type: 'authorization_exhausted',
        severity: 'warning',
        message: `Only ${auth.authorizedVisits - auth.usedVisits} authorized visit(s) remain.`,
        relatedId: auth.id,
      });
    }
  }

  /**
   * Weekly overtime projection. A warning rather than a block: agencies do
   * approve overtime, they just need to see it before it happens rather than
   * on the payroll run.
   */
  private async checkOvertime(
    input: ConflictCheckInput,
    staffId: string,
    employmentType: string,
    conflicts: ScheduleConflict[],
  ): Promise<void> {
    if (employmentType === 'contract') return;

    const weekStart = new Date(input.scheduledDate);
    weekStart.setUTCDate(weekStart.getUTCDate() - weekStart.getUTCDay());
    const weekEnd = new Date(weekStart);
    weekEnd.setUTCDate(weekEnd.getUTCDate() + 6);

    const weekVisits = await this.prisma.visit.findMany({
      where: {
        staffId,
        scheduledDate: { gte: weekStart, lte: weekEnd },
        status: { in: ['scheduled', 'in_progress', 'completed'] },
        ...(input.excludeVisitId ? { id: { not: input.excludeVisitId } } : {}),
      },
      select: { scheduledStart: true, scheduledEnd: true },
    });

    const scheduledMinutes = weekVisits.reduce(
      (total, visit) =>
        total +
        (timeToMinutes(this.timeFromDate(visit.scheduledEnd)) -
          timeToMinutes(this.timeFromDate(visit.scheduledStart))),
      0,
    );
    const thisVisitMinutes = timeToMinutes(input.endTime) - timeToMinutes(input.startTime);
    const projected = scheduledMinutes + thisVisitMinutes;

    if (projected > ConflictDetectorService.OVERTIME_WEEKLY_MINUTES) {
      const overtimeHours = ((projected - ConflictDetectorService.OVERTIME_WEEKLY_MINUTES) / 60).toFixed(1);
      conflicts.push({
        type: 'overtime_threshold',
        severity: 'warning',
        message: `This visit puts the week at ${(projected / 60).toFixed(1)} hours - ${overtimeHours} hours of overtime.`,
        metadata: { projectedMinutes: projected },
      });
    }
  }

  /** Prisma returns a `@db.Time` column as a Date on the epoch; take the clock. */
  private timeFromDate(value: Date): string {
    return value.toISOString().slice(11, 16);
  }

  private toGeoPoint(
    latitude: unknown,
    longitude: unknown,
  ): { latitude: number; longitude: number } | null {
    if (latitude === null || latitude === undefined) return null;
    if (longitude === null || longitude === undefined) return null;
    return { latitude: Number(latitude), longitude: Number(longitude) };
  }
}

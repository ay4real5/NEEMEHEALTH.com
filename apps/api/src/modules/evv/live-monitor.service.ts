import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { minutesBetween, type LiveVisitStatus } from '@alora/shared';
import { PrismaService } from '../../common/services/prisma.service';
import { LiveMonitorGateway } from './live-monitor.gateway';

/**
 * The supervisor's board: which visits are happening right now, which are
 * late, and which nobody showed up for.
 *
 * State is derived on read rather than stored. A visit does not have a "late"
 * column that some job has to keep true - lateness is a function of the
 * schedule and the clock, so computing it avoids a whole class of stale-flag
 * bugs. The cron below exists only to *push* transitions to connected clients
 * and raise alerts, not to own the truth.
 */
@Injectable()
export class LiveMonitorService {
  private readonly logger = new Logger(LiveMonitorService.name);

  /** Grace before a visit with no clock-in is called late. */
  private static readonly LATE_THRESHOLD_MINUTES = 15;
  /** Past this with no clock-in, it is treated as a no-show. */
  private static readonly NO_SHOW_THRESHOLD_MINUTES = 45;
  /** How long past the scheduled end a clock-out may be missing. */
  private static readonly OVERDUE_CLOCK_OUT_MINUTES = 60;

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: LiveMonitorGateway,
  ) {}

  async board(agencyId: string): Promise<LiveVisitStatus[]> {
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);

    const visits = await this.prisma.visit.findMany({
      where: {
        agencyId,
        scheduledDate: { gte: today, lt: tomorrow },
        status: { in: ['scheduled', 'in_progress', 'completed'] },
      },
      include: {
        patient: { select: { id: true, firstName: true, lastName: true } },
        staff: { include: { user: { select: { firstName: true, lastName: true } } } },
        evvRecord: {
          select: {
            clockInTime: true,
            clockOutTime: true,
            clockInLatitude: true,
            clockInLongitude: true,
            clockInWithinGeofence: true,
          },
        },
      },
      orderBy: { scheduledStart: 'asc' },
    });

    const now = new Date();
    return visits.map((visit) => this.toStatus(visit, now));
  }

  /**
   * Push transitions to connected dashboards.
   *
   * Runs every five minutes rather than every minute: a supervisor does not
   * act on a visit being sixty seconds late, and the query sweeps every active
   * agency. Real-time clock-in and clock-out events are emitted directly by
   * EvvService, so this only covers the *absence* of an event - which is
   * precisely the thing no request can announce.
   */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async detectLateAndMissedVisits(): Promise<void> {
    const now = new Date();
    const today = new Date(now);
    today.setUTCHours(0, 0, 0, 0);

    const candidates = await this.prisma.visit.findMany({
      where: {
        scheduledDate: today,
        status: 'scheduled',
      },
      include: {
        patient: { select: { firstName: true, lastName: true } },
        evvRecord: { select: { clockInTime: true } },
      },
    });

    for (const visit of candidates) {
      if (visit.evvRecord?.clockInTime) continue;

      const scheduledStart = this.scheduledStartInstant(visit.scheduledDate, visit.scheduledStart);
      const minutesLate = minutesBetween(scheduledStart, now);

      if (minutesLate >= LiveMonitorService.NO_SHOW_THRESHOLD_MINUTES) {
        // Mark it missed so it stops appearing as merely late, and so the
        // billing side never picks it up as a completed service.
        await this.prisma.visit.update({
          where: { id: visit.id },
          data: { status: 'missed', missedReason: 'No clock-in recorded' },
        });
        this.gateway.visitNoShow(visit.agencyId, { visitId: visit.id, staffId: visit.staffId });
        this.logger.warn(`Visit ${visit.id} marked missed: no clock-in ${minutesLate} minutes after start.`);
      } else if (minutesLate >= LiveMonitorService.LATE_THRESHOLD_MINUTES) {
        this.gateway.visitLate(visit.agencyId, {
          visitId: visit.id,
          staffId: visit.staffId,
          minutesLate,
        });
      }
    }
  }

  /**
   * A caregiver who forgot to clock out. Left alone this silently inflates
   * both the billed units and the paid hours, so it is surfaced rather than
   * auto-closed - only a human knows when the visit actually ended.
   */
  @Cron(CronExpression.EVERY_30_MINUTES)
  async detectOverdueClockOuts(): Promise<void> {
    const now = new Date();
    const cutoff = new Date(now.getTime() - LiveMonitorService.OVERDUE_CLOCK_OUT_MINUTES * 60_000);

    const stale = await this.prisma.evvRecord.findMany({
      where: {
        clockOutTime: null,
        clockInTime: { lt: cutoff },
        status: { not: 'exception' },
      },
      select: { id: true, agencyId: true, visitId: true },
    });

    for (const record of stale) {
      await this.prisma.evvRecord.update({
        where: { id: record.id },
        data: {
          status: 'exception',
          exceptionCodes: { push: 'missing_clock_out' },
          exceptionReason: 'No clock-out recorded within the expected window',
        },
      });
      this.gateway.evvException(record.agencyId, {
        evvRecordId: record.id,
        visitId: record.visitId,
        codes: ['missing_clock_out'],
      });
    }

    if (stale.length > 0) {
      this.logger.warn(`Flagged ${stale.length} visit(s) with a missing clock-out.`);
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private toStatus(visit: any, now: Date): LiveVisitStatus {
    const scheduledStart = this.scheduledStartInstant(visit.scheduledDate, visit.scheduledStart);
    const scheduledEnd = this.scheduledStartInstant(visit.scheduledDate, visit.scheduledEnd);
    const record = visit.evvRecord;

    let state: LiveVisitStatus['state'];
    let minutesLate: number | undefined;

    if (visit.status === 'completed' || record?.clockOutTime) {
      state = 'completed';
    } else if (record?.clockInTime) {
      state =
        minutesBetween(scheduledEnd, now) > LiveMonitorService.OVERDUE_CLOCK_OUT_MINUTES
          ? 'overdue_clock_out'
          : 'in_progress';
    } else {
      const late = minutesBetween(scheduledStart, now);
      if (late >= LiveMonitorService.NO_SHOW_THRESHOLD_MINUTES) {
        state = 'no_show';
        minutesLate = late;
      } else if (late >= LiveMonitorService.LATE_THRESHOLD_MINUTES) {
        state = 'late';
        minutesLate = late;
      } else {
        state = 'upcoming';
      }
    }

    return {
      visitId: visit.id,
      patientId: visit.patient.id,
      patientName: `${visit.patient.firstName} ${visit.patient.lastName}`,
      staffId: visit.staffId,
      staffName: visit.staff
        ? `${visit.staff.user.firstName} ${visit.staff.user.lastName}`
        : null,
      scheduledStart: scheduledStart.toISOString(),
      scheduledEnd: scheduledEnd.toISOString(),
      actualStart: record?.clockInTime?.toISOString() ?? null,
      state,
      minutesLate,
      lastKnownLocation:
        record?.clockInLatitude != null && record?.clockInLongitude != null
          ? {
              latitude: Number(record.clockInLatitude),
              longitude: Number(record.clockInLongitude),
            }
          : null,
      withinGeofence: record?.clockInWithinGeofence ?? null,
    };
  }

  private scheduledStartInstant(scheduledDate: Date, time: Date): Date {
    return new Date(
      `${scheduledDate.toISOString().slice(0, 10)}T${time.toISOString().slice(11, 19)}.000Z`,
    );
  }
}

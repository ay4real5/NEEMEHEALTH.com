import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EvvMethod, Prisma } from '@prisma/client';
import {
  AUDIT_ACTIONS,
  checkGeofence,
  getEvvStateConfig,
  isValidCoordinate,
  minutesBetween,
  type EvvExceptionCode,
  type GeoPoint,
} from '@alora/shared';
import { AuditService } from '../../common/services/audit.service';
import { PrismaService } from '../../common/services/prisma.service';
import type { ClockInDto, ClockOutDto } from './dto/clock.dto';

export interface EvvActor {
  userId: string;
  agencyId: string;
  staffProfileId?: string;
  ipAddress?: string;
  correlationId?: string;
}

/**
 * Electronic Visit Verification.
 *
 * Captures the six data elements the 21st Century Cures Act requires: type of
 * service, patient, caregiver, date, time in and out, and location.
 *
 * Two constraints shape everything here:
 *
 *  1. The record is evidence. A caregiver who was at the door but had no
 *     signal must still be able to work, so a failed geo-fence check produces
 *     an exception for a supervisor to resolve - never a refusal to clock in.
 *     Blocking the clock-in would only push staff to record times later from
 *     memory, which is worse data and a worse audit trail.
 *
 *  2. The mobile app is offline-first. A clock event may arrive minutes or
 *     hours late, possibly more than once, so writes are idempotent on a
 *     client-supplied key and the recorded time is the one the device
 *     captured, not the one the server received.
 */
@Injectable()
export class EvvService {
  private readonly logger = new Logger(EvvService.name);
  /** Minutes past the scheduled start before a visit is flagged late. */
  private static readonly LATE_ARRIVAL_MINUTES = 15;
  /** How far a captured time may drift from the server clock before review. */
  private static readonly MAX_CLOCK_DRIFT_MINUTES = 120;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  async clockIn(dto: ClockInDto, actor: EvvActor) {
    // Replay of an offline queue: return the existing record rather than
    // creating a duplicate or erroring, so the client can retry freely.
    const existing = await this.prisma.evvRecord.findUnique({
      where: { idempotencyKey: dto.idempotencyKey },
    });
    if (existing) return existing;

    const visit = await this.loadVisitForActor(dto.visitId, actor);

    if (visit.evvRecord?.clockInTime) {
      throw new ConflictException('This visit has already been clocked in.');
    }

    const capturedAt = this.resolveCapturedAt(dto.capturedAt);
    const exceptions: EvvExceptionCode[] = [];

    const geo = this.evaluateLocation(
      dto.method,
      dto.location,
      dto.accuracyMeters,
      visit.patient,
      exceptions,
    );

    if (dto.method === 'telephony') {
      this.verifyCallerId(dto.phoneNumber, visit.patient, exceptions);
    }
    if (dto.method === 'manual') {
      // A manual entry is valid but is the single largest source of state EVV
      // findings, so it is always flagged for review.
      exceptions.push('manual_entry');
    }

    const scheduledStart = this.combineVisitStart(visit.scheduledDate, visit.scheduledStart);
    const minutesLate = minutesBetween(scheduledStart, capturedAt);
    if (minutesLate > EvvService.LATE_ARRIVAL_MINUTES) {
      exceptions.push('late_arrival');
    }

    const record = await this.prisma.$transaction(async (tx) => {
      const created = await tx.evvRecord.create({
        data: {
          visitId: visit.id,
          agencyId: visit.agencyId,
          staffId: visit.staffId!,
          patientId: visit.patientId,
          serviceType: visit.visitType,
          serviceDate: visit.scheduledDate,
          clockInTime: capturedAt,
          clockInMethod: dto.method,
          clockInLatitude: dto.location?.latitude,
          clockInLongitude: dto.location?.longitude,
          clockInAccuracyMeters: dto.accuracyMeters,
          clockInPhoneNumber: dto.phoneNumber,
          clockInWithinGeofence: geo?.withinGeofence ?? null,
          clockInDistanceMeters: geo?.distanceMeters ?? null,
          status: exceptions.length > 0 ? 'exception' : 'pending',
          exceptionCodes: exceptions,
          exceptionReason: exceptions.length > 0 ? this.describeExceptions(exceptions) : null,
          idempotencyKey: dto.idempotencyKey,
        },
      });

      await tx.visit.update({
        where: { id: visit.id },
        data: { status: 'in_progress', actualStart: capturedAt },
      });

      return created;
    });

    await this.audit.record({
      agencyId: actor.agencyId,
      userId: actor.userId,
      action: AUDIT_ACTIONS.EVV_CLOCK_IN,
      resourceType: 'evv_records',
      resourceId: record.id,
      details: {
        visitId: visit.id,
        method: dto.method,
        withinGeofence: geo?.withinGeofence,
        exceptions,
      },
      ipAddress: actor.ipAddress,
      correlationId: actor.correlationId,
    });

    return record;
  }

  async clockOut(dto: ClockOutDto, actor: EvvActor) {
    const visit = await this.loadVisitForActor(dto.visitId, actor);
    const record = visit.evvRecord;

    if (!record?.clockInTime) {
      throw new BadRequestException('This visit has not been clocked in.');
    }
    if (record.clockOutTime) {
      // Idempotent: a replayed clock-out returns the settled record.
      return record;
    }

    const capturedAt = this.resolveCapturedAt(dto.capturedAt);

    if (capturedAt <= record.clockInTime) {
      throw new BadRequestException('Clock-out time must be after clock-in time.');
    }

    const exceptions: EvvExceptionCode[] = [...(record.exceptionCodes as EvvExceptionCode[])];

    const geo = this.evaluateLocation(
      dto.method,
      dto.location,
      dto.accuracyMeters,
      visit.patient,
      exceptions,
    );

    const totalMinutes = minutesBetween(record.clockInTime, capturedAt);
    const scheduledMinutes = this.scheduledDurationMinutes(visit.scheduledStart, visit.scheduledEnd);

    // A visit materially shorter than authorised is the pattern payers audit,
    // so it is surfaced rather than silently billed at the scheduled units.
    if (scheduledMinutes > 0 && totalMinutes < scheduledMinutes * 0.75) {
      exceptions.push('early_departure');
    }
    if (scheduledMinutes > 0 && totalMinutes > scheduledMinutes * 1.5) {
      exceptions.push('duration_mismatch');
    }

    const stateConfig = await this.stateConfigFor(visit.agencyId);
    if (stateConfig?.requiresPatientSignature && !dto.patientSignatureKey) {
      exceptions.push('no_signature');
    }

    const deduped = [...new Set(exceptions)];

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.evvRecord.update({
        where: { id: record.id },
        data: {
          clockOutTime: capturedAt,
          clockOutMethod: dto.method,
          clockOutLatitude: dto.location?.latitude,
          clockOutLongitude: dto.location?.longitude,
          clockOutAccuracyMeters: dto.accuracyMeters,
          clockOutPhoneNumber: dto.phoneNumber,
          clockOutWithinGeofence: geo?.withinGeofence ?? null,
          clockOutDistanceMeters: geo?.distanceMeters ?? null,
          patientSignatureKey: dto.patientSignatureKey,
          caregiverSignatureKey: dto.caregiverSignatureKey,
          totalMinutes,
          status: deduped.length > 0 ? 'exception' : 'verified',
          exceptionCodes: deduped,
          exceptionReason: deduped.length > 0 ? this.describeExceptions(deduped) : null,
        },
      });

      await tx.visit.update({
        where: { id: visit.id },
        data: { status: 'completed', actualEnd: capturedAt },
      });

      if (dto.completedTaskIds?.length) {
        await tx.visitTask.updateMany({
          where: { id: { in: dto.completedTaskIds }, visitId: visit.id },
          data: { isCompleted: true, completedAt: capturedAt },
        });
      }

      // Consume an authorisation unit only once the visit actually happened.
      if (visit.authorizationId) {
        await tx.authorization.update({
          where: { id: visit.authorizationId },
          data: {
            usedVisits: { increment: 1 },
            usedHours: { increment: totalMinutes / 60 },
          },
        });
      }

      return result;
    });

    await this.audit.record({
      agencyId: actor.agencyId,
      userId: actor.userId,
      action: AUDIT_ACTIONS.EVV_CLOCK_OUT,
      resourceType: 'evv_records',
      resourceId: updated.id,
      details: { visitId: visit.id, method: dto.method, totalMinutes, exceptions: deduped },
      ipAddress: actor.ipAddress,
      correlationId: actor.correlationId,
    });

    return updated;
  }

  /**
   * Supervisor correction of a clocked time.
   *
   * The prior values are appended to `editHistory` rather than overwritten.
   * States audit EVV edits directly, and "the time was changed, by whom, from
   * what, and why" is the question they ask.
   */
  async amend(
    recordId: string,
    changes: { clockInTime?: Date; clockOutTime?: Date; reason: string },
    actor: EvvActor,
  ) {
    const record = await this.prisma.evvRecord.findFirst({
      where: { id: recordId, agencyId: actor.agencyId },
    });
    if (!record) throw new NotFoundException('EVV record not found.');

    if (record.aggregatorStatus === 'accepted') {
      throw new ConflictException(
        'This record has already been accepted by the state aggregator and cannot be edited here.',
      );
    }

    const history = Array.isArray(record.editHistory) ? record.editHistory : [];
    const entry = {
      editedAt: new Date().toISOString(),
      editedBy: actor.userId,
      reason: changes.reason,
      previous: {
        clockInTime: record.clockInTime?.toISOString() ?? null,
        clockOutTime: record.clockOutTime?.toISOString() ?? null,
      },
    };

    const clockIn = changes.clockInTime ?? record.clockInTime;
    const clockOut = changes.clockOutTime ?? record.clockOutTime;

    if (clockIn && clockOut && clockOut <= clockIn) {
      throw new BadRequestException('Clock-out time must be after clock-in time.');
    }

    const exceptions = new Set(record.exceptionCodes as EvvExceptionCode[]);
    exceptions.add('manual_entry');

    const updated = await this.prisma.evvRecord.update({
      where: { id: recordId },
      data: {
        clockInTime: clockIn,
        clockOutTime: clockOut,
        totalMinutes: clockIn && clockOut ? minutesBetween(clockIn, clockOut) : null,
        exceptionCodes: [...exceptions],
        status: 'exception',
        editHistory: [...history, entry] as Prisma.InputJsonValue,
      },
    });

    await this.audit.record({
      agencyId: actor.agencyId,
      userId: actor.userId,
      action: AUDIT_ACTIONS.EVV_EDIT,
      resourceType: 'evv_records',
      resourceId: recordId,
      details: { reason: changes.reason },
      ipAddress: actor.ipAddress,
    });

    return updated;
  }

  /** Supervisor sign-off that clears an exception and makes the visit billable. */
  async verify(recordId: string, note: string | undefined, actor: EvvActor) {
    const record = await this.prisma.evvRecord.findFirst({
      where: { id: recordId, agencyId: actor.agencyId },
    });
    if (!record) throw new NotFoundException('EVV record not found.');

    if (!record.clockInTime || !record.clockOutTime) {
      throw new BadRequestException(
        'A record cannot be verified until both clock-in and clock-out are present.',
      );
    }

    const updated = await this.prisma.evvRecord.update({
      where: { id: recordId },
      data: {
        status: 'verified',
        verifiedById: actor.userId,
        verifiedAt: new Date(),
        exceptionReason: note ?? record.exceptionReason,
      },
    });

    await this.audit.record({
      agencyId: actor.agencyId,
      userId: actor.userId,
      action: AUDIT_ACTIONS.EVV_VERIFY,
      resourceType: 'evv_records',
      resourceId: recordId,
      details: { clearedExceptions: record.exceptionCodes },
    });

    return updated;
  }

  async complianceStats(agencyId: string, from: Date, to: Date) {
    const [totalVisits, records] = await Promise.all([
      this.prisma.visit.count({
        where: {
          agencyId,
          scheduledDate: { gte: from, lte: to },
          status: { in: ['completed', 'in_progress'] },
        },
      }),
      this.prisma.evvRecord.findMany({
        where: { agencyId, serviceDate: { gte: from, lte: to } },
        select: {
          clockInMethod: true,
          status: true,
          exceptionCodes: true,
          aggregatorStatus: true,
        },
      }),
    ]);

    const captured = records.length;
    return {
      totalVisits,
      evvCaptured: captured,
      compliancePercentage: totalVisits === 0 ? 100 : Math.round((captured / totalVisits) * 100),
      gpsCaptured: records.filter((r) => r.clockInMethod === 'gps').length,
      telephonyCaptured: records.filter((r) => r.clockInMethod === 'telephony').length,
      manualEntries: records.filter((r) => r.clockInMethod === 'manual').length,
      exceptions: records.filter((r) => r.status === 'exception').length,
      pendingAggregatorSubmission: records.filter(
        (r) => r.aggregatorStatus === null || r.aggregatorStatus === 'pending',
      ).length,
    };
  }

  // ---- internals ---------------------------------------------------------

  private async loadVisitForActor(visitId: string, actor: EvvActor) {
    const visit = await this.prisma.visit.findFirst({
      where: { id: visitId, agencyId: actor.agencyId },
      include: {
        evvRecord: true,
        patient: {
          select: { id: true, latitude: true, longitude: true, geoFenceRadiusMeters: true, phoneHome: true },
        },
      },
    });

    if (!visit) throw new NotFoundException('Visit not found.');
    if (!visit.staffId) {
      throw new BadRequestException('This visit has no assigned staff member.');
    }
    // A caregiver may only clock their own visit. Supervisors correcting a
    // record go through amend(), which is audited differently.
    if (actor.staffProfileId && visit.staffId !== actor.staffProfileId) {
      throw new ForbiddenException('This visit is assigned to another staff member.');
    }
    if (visit.status === 'cancelled') {
      throw new BadRequestException('This visit was cancelled.');
    }

    return visit;
  }

  /**
   * Geo-fence evaluation. Returns null when location was not applicable
   * (telephony, manual) so the caller can distinguish "outside the fence" from
   * "no location expected".
   */
  private evaluateLocation(
    method: EvvMethod,
    location: GeoPoint | undefined,
    accuracyMeters: number | undefined,
    patient: { latitude: unknown; longitude: unknown; geoFenceRadiusMeters: number },
    exceptions: EvvExceptionCode[],
  ) {
    if (method !== 'gps') return null;

    if (!isValidCoordinate(location)) {
      // The device could not get a fix. Recorded, flagged, and allowed
      // through - the alternative is a caregiver unable to start work.
      exceptions.push('gps_unavailable');
      return null;
    }

    const home =
      patient.latitude !== null && patient.longitude !== null
        ? { latitude: Number(patient.latitude), longitude: Number(patient.longitude) }
        : null;

    if (!home) {
      // The patient address was never geocoded, so there is no fence to test.
      this.logger.warn('EVV clock event for a patient with no geocoded address.');
      return null;
    }

    const radius =
      patient.geoFenceRadiusMeters ||
      this.config.get<number>('maps.defaultGeofenceRadiusMeters', 200);

    const result = checkGeofence(location, home, radius, accuracyMeters ?? 0);
    if (!result.withinGeofence) exceptions.push('outside_geofence');
    return result;
  }

  /** For telephony EVV the caller ID stands in for location. */
  private verifyCallerId(
    phoneNumber: string | undefined,
    patient: { phoneHome: string | null },
    exceptions: EvvExceptionCode[],
  ): void {
    if (!phoneNumber || !patient.phoneHome) {
      exceptions.push('unknown_phone_number');
      return;
    }
    const normalise = (value: string) => value.replace(/\D/g, '').slice(-10);
    if (normalise(phoneNumber) !== normalise(patient.phoneHome)) {
      exceptions.push('unknown_phone_number');
    }
  }

  /**
   * Trust the device's captured timestamp so an offline visit records when it
   * happened - but not unboundedly. A wildly skewed device clock is clamped to
   * server time rather than writing a nonsense service time.
   */
  private resolveCapturedAt(capturedAt: string | undefined): Date {
    if (!capturedAt) return new Date();
    const captured = new Date(capturedAt);
    if (Number.isNaN(captured.getTime())) return new Date();

    const driftMinutes = Math.abs(minutesBetween(captured, new Date()));
    if (driftMinutes > EvvService.MAX_CLOCK_DRIFT_MINUTES) {
      this.logger.warn(`Device clock drift of ${driftMinutes} minutes; using server time.`);
      return new Date();
    }
    // A future timestamp is never legitimate for an event that has occurred.
    return captured > new Date() ? new Date() : captured;
  }

  private async stateConfigFor(agencyId: string) {
    const agency = await this.prisma.agency.findUnique({
      where: { id: agencyId },
      select: { state: true, evvStateConfig: true },
    });
    if (!agency?.state) return null;
    const override = agency.evvStateConfig as Record<string, unknown> | null;
    if (override && typeof override === 'object' && agency.state in override) {
      return override[agency.state] as { requiresPatientSignature?: boolean };
    }
    return getEvvStateConfig(agency.state) ?? null;
  }

  private combineVisitStart(scheduledDate: Date, scheduledStart: Date): Date {
    const date = scheduledDate.toISOString().slice(0, 10);
    const time = scheduledStart.toISOString().slice(11, 19);
    return new Date(`${date}T${time}.000Z`);
  }

  private scheduledDurationMinutes(start: Date, end: Date): number {
    const startMinutes = start.getUTCHours() * 60 + start.getUTCMinutes();
    const endMinutes = end.getUTCHours() * 60 + end.getUTCMinutes();
    return endMinutes - startMinutes;
  }

  private describeExceptions(codes: EvvExceptionCode[]): string {
    const labels: Record<EvvExceptionCode, string> = {
      outside_geofence: 'Clock event occurred outside the patient geo-fence',
      missing_clock_out: 'No clock-out was recorded',
      missing_clock_in: 'No clock-in was recorded',
      manual_entry: 'Time was entered manually',
      duration_mismatch: 'Visit duration differs materially from the schedule',
      late_arrival: 'Caregiver arrived after the scheduled start',
      early_departure: 'Visit ended materially earlier than scheduled',
      no_signature: 'Required patient signature was not captured',
      unknown_phone_number: 'Call did not originate from the patient phone number',
      gps_unavailable: 'Device could not obtain a location fix',
    };
    return codes.map((c) => labels[c]).join('; ');
  }
}

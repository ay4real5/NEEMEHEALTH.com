import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  AUDIT_ACTIONS,
  eachDayInRange,
  toISODate,
  type ConflictCheckResult,
} from '@alora/shared';
import { AuditService } from '../../common/services/audit.service';
import { PrismaService } from '../../common/services/prisma.service';
import { paginated } from '../../common/dto/pagination.dto';
import { ConflictDetectorService } from './conflict-detector.service';
import type { CreateVisitDto, ListVisitsDto, UpdateVisitDto } from './dto/visit.dto';
import type { CreateRecurrenceDto } from './dto/recurrence.dto';

export interface Actor {
  userId: string;
  agencyId: string;
  ipAddress?: string;
}

@Injectable()
export class SchedulingService {
  /** How far ahead a recurrence rule materialises visits. */
  private static readonly RECURRENCE_HORIZON_DAYS = 60;

  constructor(
    private readonly prisma: PrismaService,
    private readonly conflicts: ConflictDetectorService,
    private readonly audit: AuditService,
  ) {}

  async list(agencyId: string, query: ListVisitsDto) {
    const where: Prisma.VisitWhereInput = {
      agencyId,
      ...(query.patientId ? { patientId: query.patientId } : {}),
      ...(query.staffId ? { staffId: query.staffId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.unassigned ? { staffId: null } : {}),
      ...(query.from || query.to
        ? {
            scheduledDate: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };

    const [data, total] = await Promise.all([
      this.prisma.visit.findMany({
        where,
        include: {
          patient: { select: { id: true, firstName: true, lastName: true, city: true } },
          staff: { include: { user: { select: { firstName: true, lastName: true } } } },
          evvRecord: { select: { status: true, clockInTime: true, clockOutTime: true } },
        },
        orderBy: [{ scheduledDate: 'asc' }, { scheduledStart: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.visit.count({ where }),
    ]);

    return paginated(data, total, query.page, query.limit);
  }

  async findOne(agencyId: string, id: string) {
    const visit = await this.prisma.visit.findFirst({
      where: { id, agencyId },
      include: {
        patient: true,
        staff: { include: { user: { select: { firstName: true, lastName: true, phone: true } } } },
        evvRecord: true,
        notes_: true,
        vitals: true,
        tasks: { orderBy: { sortOrder: 'asc' } },
        authorization: true,
      },
    });
    if (!visit) throw new NotFoundException('Visit not found.');
    return visit;
  }

  /** Dry run of the conflict checks, so the UI can warn before submitting. */
  async checkConflicts(agencyId: string, dto: CreateVisitDto): Promise<ConflictCheckResult> {
    return this.conflicts.check({
      agencyId,
      patientId: dto.patientId,
      staffId: dto.staffId,
      visitType: dto.visitType,
      scheduledDate: new Date(dto.scheduledDate),
      startTime: dto.scheduledStart,
      endTime: dto.scheduledEnd,
      authorizationId: dto.authorizationId,
    });
  }

  async create(dto: CreateVisitDto, actor: Actor) {
    if (dto.scheduledEnd <= dto.scheduledStart) {
      throw new BadRequestException('The visit must end after it starts.');
    }

    const conflicts = await this.checkConflicts(actor.agencyId, dto);

    if (conflicts.hasBlockingConflicts && !dto.overrideReason) {
      // Surfaced as a 409 with the full list, so the scheduler sees every
      // problem at once instead of fixing them one save at a time.
      throw new ConflictException({
        message: 'This visit has blocking conflicts.',
        conflicts: conflicts.conflicts,
      });
    }

    const visit = await this.prisma.visit.create({
      data: {
        agencyId: actor.agencyId,
        patientId: dto.patientId,
        staffId: dto.staffId ?? null,
        authorizationId: dto.authorizationId ?? null,
        visitType: dto.visitType,
        serviceCode: dto.serviceCode ?? null,
        scheduledDate: new Date(dto.scheduledDate),
        scheduledStart: this.toTime(dto.scheduledStart),
        scheduledEnd: this.toTime(dto.scheduledEnd),
        priority: dto.priority ?? 'normal',
        notes: dto.notes ?? null,
        createdById: actor.userId,
        // An override is recorded on the visit itself, not just in the audit
        // log - a surveyor asking why a visit was scheduled against an expired
        // credential should find the answer on the record.
        conflictOverride: dto.overrideReason
          ? ({
              reason: dto.overrideReason,
              overriddenBy: actor.userId,
              overriddenAt: new Date().toISOString(),
              conflicts: conflicts.conflicts,
            } as unknown as Prisma.InputJsonValue)
          : undefined,
      },
    });

    if (dto.tasks?.length) {
      await this.prisma.visitTask.createMany({
        data: dto.tasks.map((task, index) => ({
          visitId: visit.id,
          taskName: task,
          sortOrder: index,
        })),
      });
    }

    await this.audit.record({
      agencyId: actor.agencyId,
      userId: actor.userId,
      action: dto.overrideReason
        ? AUDIT_ACTIONS.OVERRIDE_SCHEDULE_CONFLICT
        : AUDIT_ACTIONS.CREATE_VISIT,
      resourceType: 'visits',
      resourceId: visit.id,
      details: { patientId: dto.patientId, staffId: dto.staffId, conflicts: conflicts.conflicts },
      ipAddress: actor.ipAddress,
    });

    return { visit, conflicts: conflicts.conflicts };
  }

  async update(id: string, dto: UpdateVisitDto, actor: Actor) {
    const existing = await this.prisma.visit.findFirst({
      where: { id, agencyId: actor.agencyId },
    });
    if (!existing) throw new NotFoundException('Visit not found.');

    // Once a visit has started, its schedule is history. Changing it would
    // silently rewrite what the EVV record is evidence of.
    if (existing.status === 'in_progress' || existing.status === 'completed') {
      const reschedules = dto.scheduledDate || dto.scheduledStart || dto.scheduledEnd || dto.staffId;
      if (reschedules) {
        throw new ConflictException(
          'A visit that has already started cannot be rescheduled or reassigned.',
        );
      }
    }

    const visit = await this.prisma.visit.update({
      where: { id },
      data: {
        ...(dto.staffId !== undefined ? { staffId: dto.staffId } : {}),
        ...(dto.scheduledDate ? { scheduledDate: new Date(dto.scheduledDate) } : {}),
        ...(dto.scheduledStart ? { scheduledStart: this.toTime(dto.scheduledStart) } : {}),
        ...(dto.scheduledEnd ? { scheduledEnd: this.toTime(dto.scheduledEnd) } : {}),
        ...(dto.serviceCode !== undefined ? { serviceCode: dto.serviceCode } : {}),
        ...(dto.priority ? { priority: dto.priority } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      },
    });

    await this.audit.record({
      agencyId: actor.agencyId,
      userId: actor.userId,
      action: AUDIT_ACTIONS.UPDATE_VISIT,
      resourceType: 'visits',
      resourceId: id,
      details: { changes: dto },
      ipAddress: actor.ipAddress,
    });

    return visit;
  }

  async cancel(id: string, reason: string, actor: Actor) {
    const visit = await this.prisma.visit.findFirst({
      where: { id, agencyId: actor.agencyId },
    });
    if (!visit) throw new NotFoundException('Visit not found.');
    if (visit.status === 'completed') {
      throw new ConflictException('A completed visit cannot be cancelled.');
    }

    const cancelled = await this.prisma.visit.update({
      where: { id },
      data: { status: 'cancelled', cancelReason: reason },
    });

    await this.audit.record({
      agencyId: actor.agencyId,
      userId: actor.userId,
      action: AUDIT_ACTIONS.CANCEL_VISIT,
      resourceType: 'visits',
      resourceId: id,
      details: { reason },
      ipAddress: actor.ipAddress,
    });

    return cancelled;
  }

  /**
   * Create a recurrence rule and materialise the visits it implies.
   *
   * Visits are real rows, not computed on the fly, because everything
   * downstream - assignment, EVV, billing, payroll - attaches to a visit id. A
   * rolling horizon keeps an indefinite rule from generating unbounded rows.
   */
  async createRecurrence(dto: CreateRecurrenceDto, actor: Actor) {
    const rule = await this.prisma.recurrenceRule.create({
      data: {
        agencyId: actor.agencyId,
        patientId: dto.patientId,
        staffId: dto.staffId ?? null,
        visitType: dto.visitType,
        serviceCode: dto.serviceCode ?? null,
        frequency: dto.frequency,
        daysOfWeek: dto.daysOfWeek,
        startTime: this.toTime(dto.startTime),
        endTime: this.toTime(dto.endTime),
        startDate: new Date(dto.startDate),
        endDate: dto.endDate ? new Date(dto.endDate) : null,
        maxOccurrences: dto.maxOccurrences ?? null,
      },
    });

    const generated = await this.materialiseRecurrence(rule.id, actor);
    return { rule, visitsCreated: generated };
  }

  async materialiseRecurrence(ruleId: string, actor: Actor): Promise<number> {
    const rule = await this.prisma.recurrenceRule.findFirst({
      where: { id: ruleId, agencyId: actor.agencyId, isActive: true },
    });
    if (!rule) throw new NotFoundException('Recurrence rule not found.');

    const horizon = new Date();
    horizon.setUTCDate(horizon.getUTCDate() + SchedulingService.RECURRENCE_HORIZON_DAYS);

    const from = rule.generatedThrough ?? rule.startDate;
    const to = rule.endDate && rule.endDate < horizon ? rule.endDate : horizon;
    if (to <= from) return 0;

    const candidateDates = eachDayInRange(toISODate(from), toISODate(to)).filter((date) => {
      const dow = new Date(`${date}T00:00:00.000Z`).getUTCDay();
      if (!rule.daysOfWeek.includes(dow)) return false;
      if (rule.frequency === 'biweekly') {
        // Every other week, counted from the rule's own start date.
        const weeks = Math.floor(
          (new Date(`${date}T00:00:00.000Z`).getTime() - rule.startDate.getTime()) /
            (7 * 86_400_000),
        );
        return weeks % 2 === 0;
      }
      return true;
    });

    const limited =
      rule.maxOccurrences !== null
        ? candidateDates.slice(0, Math.max(0, rule.maxOccurrences))
        : candidateDates;

    if (limited.length === 0) return 0;

    // skipDuplicates covers a re-run overlapping an already-generated window.
    const result = await this.prisma.visit.createMany({
      data: limited.map((date) => ({
        agencyId: rule.agencyId,
        patientId: rule.patientId,
        staffId: rule.staffId,
        visitType: rule.visitType,
        serviceCode: rule.serviceCode,
        scheduledDate: new Date(`${date}T00:00:00.000Z`),
        scheduledStart: rule.startTime,
        scheduledEnd: rule.endTime,
        isRecurring: true,
        recurrenceRuleId: rule.id,
        createdById: actor.userId,
      })),
      skipDuplicates: true,
    });

    await this.prisma.recurrenceRule.update({
      where: { id: rule.id },
      data: { generatedThrough: to },
    });

    return result.count;
  }

  /** Prisma `@db.Time` columns round-trip as a Date on the epoch. */
  private toTime(value: string): Date {
    return new Date(`1970-01-01T${value}:00.000Z`);
  }
}

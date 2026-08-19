import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthenticatedUser } from '@alora/shared';
import { AUDIT_ACTIONS, VISIT_TYPE_DISCIPLINES, type VisitType } from '@alora/shared';
import { AuditService } from '../../common/services/audit.service';
import { PrismaService } from '../../common/services/prisma.service';
import { RedisService } from '../../common/services/redis.service';
import { NotificationsService } from '../notifications/notifications.service';
import { LiveMonitorGateway } from '../evv/live-monitor.gateway';
import type { Actor } from './scheduling.service';

/**
 * Open shifts: unassigned visits broadcast to qualified staff.
 *
 * The interesting problem is the claim race. Broadcasting a shift to forty
 * caregivers means several may tap "claim" within the same second, and the
 * losers must be told cleanly rather than all appearing to succeed. Two
 * mechanisms handle it: a Redis lock to serialise the attempt, and a
 * conditional update that only matches a shift still in `open` - so even if
 * the lock is lost to an expiry, the database is the final arbiter.
 */
@Injectable()
export class OpenShiftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly gateway: LiveMonitorGateway,
  ) {}

  /**
   * Caregivers see only shifts they could actually work; schedulers see all.
   * Showing an aide an RN shift they cannot claim is noise that trains people
   * to ignore the board.
   */
  async list(user: AuthenticatedUser) {
    const isScheduler = !user.staffProfileId;

    if (isScheduler) {
      return this.prisma.openShift.findMany({
        where: { agencyId: user.agencyId, status: { in: ['open', 'claimed'] } },
        include: {
          patient: { select: { firstName: true, lastName: true, city: true, zip: true } },
          claimedBy: { include: { user: { select: { firstName: true, lastName: true } } } },
        },
        orderBy: [{ scheduledDate: 'asc' }, { startTime: 'asc' }],
      });
    }

    const staff = await this.prisma.staffProfile.findUniqueOrThrow({
      where: { id: user.staffProfileId },
      select: { discipline: true, skills: true, serviceAreaZipCodes: true },
    });

    const shifts = await this.prisma.openShift.findMany({
      where: {
        agencyId: user.agencyId,
        status: 'open',
        requiredDiscipline: staff.discipline,
        scheduledDate: { gte: new Date(new Date().toISOString().slice(0, 10)) },
      },
      include: { patient: { select: { firstName: true, lastName: true, city: true, zip: true } } },
      orderBy: [{ scheduledDate: 'asc' }, { startTime: 'asc' }],
    });

    return shifts.filter((shift) => {
      const hasSkills = shift.requiredSkills.every((skill) => staff.skills.includes(skill));
      const inArea =
        staff.serviceAreaZipCodes.length === 0 ||
        !shift.patient.zip ||
        staff.serviceAreaZipCodes.includes(shift.patient.zip);
      return hasSkills && inArea;
    });
  }

  async claim(openShiftId: string, user: AuthenticatedUser) {
    if (!user.staffProfileId) {
      throw new ForbiddenException('Only staff members can claim a shift.');
    }

    const lockToken = await this.redis.acquireLock(`open-shift:${openShiftId}`, 10);
    if (!lockToken) {
      throw new ConflictException('Another staff member is claiming this shift. Try again.');
    }

    try {
      const shift = await this.prisma.openShift.findFirst({
        where: { id: openShiftId, agencyId: user.agencyId },
      });
      if (!shift) throw new NotFoundException('Open shift not found.');
      if (shift.status !== 'open') {
        throw new ConflictException('This shift is no longer available.');
      }
      if (shift.expiresAt && shift.expiresAt < new Date()) {
        throw new ConflictException('This shift posting has expired.');
      }

      await this.assertQualified(user.staffProfileId, shift);

      // Conditional on status still being `open`: the count tells us whether
      // we won the race, without trusting the read above.
      const result = await this.prisma.openShift.updateMany({
        where: { id: openShiftId, status: 'open' },
        data: { status: 'claimed', claimedById: user.staffProfileId, claimedAt: new Date() },
      });

      if (result.count === 0) {
        throw new ConflictException('This shift was just claimed by someone else.');
      }

      await this.audit.record({
        agencyId: user.agencyId,
        userId: user.id,
        action: AUDIT_ACTIONS.CLAIM_OPEN_SHIFT,
        resourceType: 'open_shifts',
        resourceId: openShiftId,
      });

      return this.prisma.openShift.findUniqueOrThrow({ where: { id: openShiftId } });
    } finally {
      await this.redis.releaseLock(`open-shift:${openShiftId}`, lockToken);
    }
  }

  /** Scheduler approval turns a claim into a real assignment on the visit. */
  async assign(openShiftId: string, actor: Actor) {
    const shift = await this.prisma.openShift.findFirst({
      where: { id: openShiftId, agencyId: actor.agencyId },
    });
    if (!shift) throw new NotFoundException('Open shift not found.');
    if (!shift.claimedById) {
      throw new ConflictException('This shift has not been claimed by anyone.');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.openShift.update({
        where: { id: openShiftId },
        data: { status: 'assigned', assignedById: actor.userId },
      });

      if (shift.visitId) {
        await tx.visit.update({
          where: { id: shift.visitId },
          data: { staffId: shift.claimedById },
        });
      }

      return result;
    });

    if (shift.visitId) {
      this.gateway.shiftAssigned(actor.agencyId, {
        visitId: shift.visitId,
        staffId: shift.claimedById,
      });
    }

    await this.notifications.notifyStaff(shift.claimedById, {
      type: 'shift_assigned',
      title: 'Shift assigned',
      body: `Your claimed shift on ${shift.scheduledDate.toISOString().slice(0, 10)} has been approved.`,
      actionUrl: shift.visitId ? `/visits/${shift.visitId}` : undefined,
    });

    await this.audit.record({
      agencyId: actor.agencyId,
      userId: actor.userId,
      action: AUDIT_ACTIONS.ASSIGN_STAFF,
      resourceType: 'open_shifts',
      resourceId: openShiftId,
      details: { staffId: shift.claimedById, visitId: shift.visitId },
      ipAddress: actor.ipAddress,
    });

    return updated;
  }

  /**
   * Re-check qualification at claim time, not just at broadcast time. A
   * licence can lapse between the two, and the broadcast filter is a
   * convenience - this is the control.
   */
  private async assertQualified(
    staffProfileId: string,
    shift: { requiredDiscipline: string; requiredSkills: string[]; visitType: string; scheduledDate: Date },
  ): Promise<void> {
    const staff = await this.prisma.staffProfile.findUniqueOrThrow({
      where: { id: staffProfileId },
      include: { credentials: { where: { credentialType: 'license' } } },
    });

    if (!staff.isActive) {
      throw new ForbiddenException('Your profile is not active.');
    }

    if (staff.discipline !== shift.requiredDiscipline) {
      const allowed = VISIT_TYPE_DISCIPLINES[shift.visitType as VisitType] ?? [];
      if (!allowed.includes(staff.discipline)) {
        throw new ForbiddenException(
          `This shift requires ${shift.requiredDiscipline}; your discipline is ${staff.discipline}.`,
        );
      }
    }

    const missingSkills = shift.requiredSkills.filter((s) => !staff.skills.includes(s));
    if (missingSkills.length > 0) {
      throw new ForbiddenException(`This shift requires: ${missingSkills.join(', ')}.`);
    }

    const expired = staff.credentials.filter(
      (c) => c.expiryDate && c.expiryDate < shift.scheduledDate,
    );
    if (expired.length > 0) {
      throw new ForbiddenException(
        'Your licence expires before this shift date. Update your credentials first.',
      );
    }
  }
}

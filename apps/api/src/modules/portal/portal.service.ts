import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AUDIT_ACTIONS, type AuthenticatedUser } from '@alora/shared';
import { AuditService } from '../../common/services/audit.service';
import { PrismaService } from '../../common/services/prisma.service';

/**
 * Patient and family portal.
 *
 * Everything is scoped to the one patient linked to the signed-in portal
 * account. There is no id parameter anywhere in this service by design: if the
 * caller cannot name a record, they cannot enumerate other people's.
 *
 * What the portal shows is deliberately narrower than the chart. Visit
 * schedules, the care plan, and signed documents are useful to a family.
 * Raw clinical narrative and assessment scores are not - they are written for
 * clinicians and routinely misread without one.
 */
@Injectable()
export class PortalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async me(user: AuthenticatedUser) {
    const patient = await this.resolvePatient(user);

    return {
      id: patient.id,
      firstName: patient.firstName,
      lastName: patient.lastName,
      phoneCell: patient.phoneCell,
      email: patient.email,
      address: {
        line1: patient.addressLine1,
        city: patient.city,
        state: patient.state,
        zip: patient.zip,
      },
      admissionDate: patient.admissionDate,
      status: patient.status,
    };
  }

  async upcomingVisits(user: AuthenticatedUser) {
    const patient = await this.resolvePatient(user);
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);

    const visits = await this.prisma.visit.findMany({
      where: {
        patientId: patient.id,
        scheduledDate: { gte: today },
        status: { in: ['scheduled', 'in_progress'] },
      },
      select: {
        id: true,
        visitType: true,
        scheduledDate: true,
        scheduledStart: true,
        scheduledEnd: true,
        status: true,
        // First name only. A family needs to know who is coming; they do not
        // need the caregiver's full identity or contact details.
        staff: {
          select: {
            discipline: true,
            user: { select: { firstName: true } },
          },
        },
      },
      orderBy: [{ scheduledDate: 'asc' }, { scheduledStart: 'asc' }],
      take: 30,
    });

    return visits.map((visit) => ({
      id: visit.id,
      visitType: visit.visitType,
      date: visit.scheduledDate.toISOString().slice(0, 10),
      startTime: visit.scheduledStart.toISOString().slice(11, 16),
      endTime: visit.scheduledEnd.toISOString().slice(11, 16),
      status: visit.status,
      caregiverFirstName: visit.staff?.user.firstName ?? null,
      discipline: visit.staff?.discipline ?? null,
    }));
  }

  async visitHistory(user: AuthenticatedUser) {
    const patient = await this.resolvePatient(user);

    const visits = await this.prisma.visit.findMany({
      where: { patientId: patient.id, status: 'completed' },
      select: {
        id: true,
        visitType: true,
        scheduledDate: true,
        actualStart: true,
        actualEnd: true,
        staff: { select: { discipline: true, user: { select: { firstName: true } } } },
      },
      orderBy: { scheduledDate: 'desc' },
      take: 60,
    });

    await this.audit.record({
      agencyId: user.agencyId,
      userId: user.id,
      action: AUDIT_ACTIONS.VIEW_CLINICAL_RECORD,
      resourceType: 'patients',
      resourceId: patient.id,
      details: { via: 'portal', scope: 'visit_history' },
    });

    return visits;
  }

  /**
   * The care plan, reduced to goals and visit frequency. Interventions are
   * clinical instructions to staff, so they stay out of the portal view.
   */
  async carePlan(user: AuthenticatedUser) {
    const patient = await this.resolvePatient(user);

    const plan = await this.prisma.carePlan.findFirst({
      where: { patientId: patient.id, status: 'signed' },
      orderBy: { certificationPeriodStart: 'desc' },
      select: {
        id: true,
        certificationPeriodStart: true,
        certificationPeriodEnd: true,
        goals: true,
        visitFrequency: true,
        disciplinesRequired: true,
      },
    });

    if (!plan) throw new NotFoundException('No signed care plan is available.');

    await this.audit.record({
      agencyId: user.agencyId,
      userId: user.id,
      action: AUDIT_ACTIONS.VIEW_CARE_PLAN,
      resourceType: 'care_plans',
      resourceId: plan.id,
      details: { via: 'portal' },
    });

    return plan;
  }

  /** Only documents the agency has explicitly marked as patient-facing. */
  async documents(user: AuthenticatedUser) {
    const patient = await this.resolvePatient(user);

    return this.prisma.storedDocument.findMany({
      where: {
        agencyId: user.agencyId,
        ownerType: 'patient',
        ownerId: patient.id,
        category: { in: ['consent', 'care_plan', 'correspondence'] },
        status: { in: ['uploaded', 'signed'] },
      },
      select: { id: true, fileName: true, category: true, status: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Resolve the portal account to its patient. The link is the
   * `portalUserId` column on the patient - never an id from the request.
   */
  private async resolvePatient(user: AuthenticatedUser) {
    if (user.role !== 'patient') {
      throw new ForbiddenException('This endpoint is only available to portal accounts.');
    }

    const patient = await this.prisma.patient.findFirst({
      where: { portalUserId: user.id, agencyId: user.agencyId },
    });

    if (!patient) {
      throw new ForbiddenException('This account is not linked to a patient record.');
    }
    return patient;
  }
}

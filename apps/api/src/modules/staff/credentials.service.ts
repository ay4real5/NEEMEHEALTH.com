import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { daysUntil, toISODate, type StaffComplianceSummary, type CredentialType } from '@alora/shared';
import { PrismaService } from '../../common/services/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

/**
 * Credential tracking.
 *
 * An expired licence is not an administrative annoyance - it makes every visit
 * that clinician delivers unbillable and, on a Medicare survey, a
 * condition-level finding. So the system does three things: it computes status
 * rather than trusting a stored flag, it warns on a lead time the agency
 * chooses per credential, and it escalates once something has actually lapsed.
 */
@Injectable()
export class CredentialsService {
  private readonly logger = new Logger(CredentialsService.name);

  /** Credentials an agency must hold for a clinician to work at all. */
  private static readonly REQUIRED_BY_DEFAULT: CredentialType[] = [
    'license',
    'cpr',
    'background_check',
    'tb_test',
  ];

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async listForStaff(agencyId: string, staffProfileId: string) {
    const staff = await this.prisma.staffProfile.findFirst({
      where: { id: staffProfileId, agencyId },
      include: { credentials: { orderBy: { expiryDate: 'asc' } } },
    });
    if (!staff) throw new NotFoundException('Staff member not found.');

    return staff.credentials.map((credential) => ({
      ...credential,
      // Status is derived on read: a stored value goes stale the moment the
      // clock passes midnight and nothing has run.
      status: this.deriveStatus(credential.expiryDate, credential.alertDaysBefore),
      daysUntilExpiry: credential.expiryDate
        ? daysUntil(toISODate(credential.expiryDate))
        : null,
    }));
  }

  async create(
    agencyId: string,
    staffProfileId: string,
    dto: {
      credentialType: string;
      credentialName: string;
      credentialNumber?: string;
      issuingAuthority?: string;
      issueDate?: string;
      expiryDate?: string;
      alertDaysBefore?: number;
      documentId?: string;
    },
    actorUserId: string,
  ) {
    const staff = await this.prisma.staffProfile.findFirst({
      where: { id: staffProfileId, agencyId },
      select: { id: true },
    });
    if (!staff) throw new NotFoundException('Staff member not found.');

    const expiryDate = dto.expiryDate ? new Date(dto.expiryDate) : null;
    const alertDaysBefore = dto.alertDaysBefore ?? 30;

    return this.prisma.staffCredential.create({
      data: {
        staffProfileId,
        credentialType: dto.credentialType,
        credentialName: dto.credentialName,
        credentialNumber: dto.credentialNumber,
        issuingAuthority: dto.issuingAuthority,
        issueDate: dto.issueDate ? new Date(dto.issueDate) : null,
        expiryDate,
        alertDaysBefore,
        // Status is set from the date on write so the record is correct
        // immediately, without waiting for the nightly sweep.
        status: this.deriveStatus(expiryDate, alertDaysBefore),
        documentId: dto.documentId,
        verifiedById: actorUserId,
        verifiedAt: new Date(),
      },
    });
  }

  async complianceSummary(
    agencyId: string,
    staffProfileId: string,
  ): Promise<StaffComplianceSummary> {
    const credentials = await this.listForStaff(agencyId, staffProfileId);

    const expired = credentials.filter((c) => c.status === 'expired');
    const expiringSoon = credentials.filter((c) => c.status === 'expiring_soon');
    const held = new Set(credentials.map((c) => c.credentialType));
    const missing = CredentialsService.REQUIRED_BY_DEFAULT.filter((t) => !held.has(t));

    const upcoming = credentials
      .filter((c) => c.expiryDate)
      .sort((a, b) => a.expiryDate!.getTime() - b.expiryDate!.getTime())[0];

    return {
      staffProfileId,
      isCompliant: expired.length === 0 && missing.length === 0,
      expiredCredentials: expired.length,
      expiringSoonCredentials: expiringSoon.length,
      missingRequiredCredentials: missing,
      nextExpiryDate: upcoming?.expiryDate ? toISODate(upcoming.expiryDate) : null,
    };
  }

  /** Agency-wide view for the compliance dashboard. */
  async expiringAcrossAgency(agencyId: string, withinDays = 30) {
    const cutoff = new Date();
    cutoff.setUTCDate(cutoff.getUTCDate() + withinDays);

    return this.prisma.staffCredential.findMany({
      where: {
        staffProfile: { agencyId, isActive: true },
        expiryDate: { not: null, lte: cutoff },
      },
      include: {
        staffProfile: {
          select: {
            id: true,
            discipline: true,
            user: { select: { firstName: true, lastName: true, email: true } },
          },
        },
      },
      orderBy: { expiryDate: 'asc' },
    });
  }

  /**
   * Daily sweep for expiring and newly expired credentials.
   *
   * Runs at 07:00 UTC so the alert is waiting when the office opens rather
   * than arriving overnight. Each credential carries its own lead time, so a
   * licence that takes six weeks to renew can warn earlier than a TB test.
   */
  @Cron('0 7 * * *')
  async sweepExpiringCredentials(): Promise<void> {
    const credentials = await this.prisma.staffCredential.findMany({
      where: {
        expiryDate: { not: null },
        staffProfile: { isActive: true },
      },
      include: {
        staffProfile: {
          select: { id: true, userId: true, agencyId: true },
        },
      },
    });

    let warned = 0;
    let expired = 0;

    for (const credential of credentials) {
      const remaining = daysUntil(toISODate(credential.expiryDate!));
      const status = this.deriveStatus(credential.expiryDate, credential.alertDaysBefore);

      if (status === credential.status) {
        // Only act on a transition, so staff are not re-notified daily for a
        // month about the same upcoming expiry.
        continue;
      }

      await this.prisma.staffCredential.update({
        where: { id: credential.id },
        data: { status },
      });

      if (status === 'expired') {
        expired++;
        await this.notifications.notifyUser(credential.staffProfile.userId, {
          type: 'credential_expired',
          priority: 'critical',
          title: 'Credential expired',
          body: `Your ${credential.credentialName} expired on ${toISODate(credential.expiryDate!)}. You cannot be scheduled until it is renewed.`,
          relatedResourceType: 'staff_credentials',
          relatedResourceId: credential.id,
        });
        await this.alertAdministrators(credential.staffProfile.agencyId, credential.credentialName, 0);
      } else if (status === 'expiring_soon') {
        warned++;
        await this.notifications.notifyUser(credential.staffProfile.userId, {
          type: 'credential_expiring',
          priority: 'high',
          title: 'Credential expiring soon',
          body: `Your ${credential.credentialName} expires in ${remaining} day(s).`,
          relatedResourceType: 'staff_credentials',
          relatedResourceId: credential.id,
        });
      }
    }

    if (warned || expired) {
      this.logger.log(`Credential sweep: ${warned} expiring, ${expired} newly expired.`);
    }
  }

  private async alertAdministrators(
    agencyId: string,
    credentialName: string,
    daysRemaining: number,
  ): Promise<void> {
    const admins = await this.prisma.user.findMany({
      where: { agencyId, isActive: true, role: { in: ['admin', 'supervisor'] } },
      select: { id: true },
    });

    await this.notifications.notifyMany(
      admins.map((a) => a.id),
      {
        type: daysRemaining <= 0 ? 'credential_expired' : 'credential_expiring',
        priority: 'high',
        title: daysRemaining <= 0 ? 'Staff credential expired' : 'Staff credential expiring',
        // No staff name in the body: it goes out over SMS and email.
        body: `A ${credentialName} has ${daysRemaining <= 0 ? 'expired' : `${daysRemaining} day(s) left`}. Open the compliance dashboard for details.`,
        actionUrl: '/compliance',
      },
    );
  }

  private deriveStatus(
    expiryDate: Date | null,
    alertDaysBefore: number,
  ): 'active' | 'expiring_soon' | 'expired' {
    if (!expiryDate) return 'active';
    const remaining = daysUntil(toISODate(expiryDate));
    if (remaining < 0) return 'expired';
    if (remaining <= alertDaysBefore) return 'expiring_soon';
    return 'active';
  }
}

import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import type {
  NotificationChannel,
  NotificationPriority,
  NotificationType,
} from '@alora/shared';
import { PrismaService } from '../../common/services/prisma.service';

export interface NotificationInput {
  type: NotificationType;
  title: string;
  body: string;
  priority?: NotificationPriority;
  actionUrl?: string;
  relatedResourceType?: string;
  relatedResourceId?: string;
  /** Overrides the recipient's channel preferences. Use only for critical alerts. */
  forceChannels?: NotificationChannel[];
}

/**
 * Multi-channel notifications.
 *
 * The rule that shapes this: **SMS and email leave systems we control**, and
 * neither is a covered channel for PHI without a signed BAA and, for email,
 * patient consent. So an outbound message never carries clinical content. It
 * says "you have a new visit note to review" with a deep link, and the detail
 * lives behind authentication. In-app and push-to-a-logged-in-device can carry
 * more, but the same discipline is applied for consistency.
 *
 * Delivery is queued rather than inline: a Twilio timeout must not fail the
 * clock-out that triggered it.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  /** Alerts that override quiet hours and channel opt-outs. */
  private static readonly ALWAYS_DELIVER: NotificationType[] = [
    'missed_visit',
    'no_show',
    'evv_exception',
    'credential_expired',
    'system_alert',
  ];

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('notification-queue') private readonly queue: Queue,
  ) {}

  async notifyUser(userId: string, input: NotificationInput): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, agencyId: true, isActive: true },
    });
    if (!user?.isActive) return;

    const channels = await this.resolveChannels(userId, input);

    const notification = await this.prisma.notification.create({
      data: {
        agencyId: user.agencyId,
        recipientUserId: userId,
        type: input.type,
        priority: input.priority ?? 'normal',
        title: input.title,
        body: input.body,
        actionUrl: input.actionUrl,
        relatedResourceType: input.relatedResourceType,
        relatedResourceId: input.relatedResourceId,
        deliveries: {
          create: channels.map((channel) => ({ channel, status: 'queued' })),
        },
      },
      include: { deliveries: true },
    });

    for (const delivery of notification.deliveries) {
      // In-app needs no dispatch: the row itself is the delivery.
      if (delivery.channel === 'in_app') continue;
      await this.queue.add(
        'deliver',
        { deliveryId: delivery.id, notificationId: notification.id },
        { jobId: delivery.id },
      );
    }
  }

  /** Convenience for the common case of notifying by staff profile. */
  async notifyStaff(staffProfileId: string, input: NotificationInput): Promise<void> {
    const staff = await this.prisma.staffProfile.findUnique({
      where: { id: staffProfileId },
      select: { userId: true },
    });
    if (staff) await this.notifyUser(staff.userId, input);
  }

  async notifyMany(userIds: string[], input: NotificationInput): Promise<void> {
    await Promise.all(userIds.map((id) => this.notifyUser(id, input)));
  }

  async listForUser(userId: string, unreadOnly = false) {
    return this.prisma.notification.findMany({
      where: { recipientUserId: userId, ...(unreadOnly ? { readAt: null } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { deliveries: true },
    });
  }

  async markRead(userId: string, notificationId: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { id: notificationId, recipientUserId: userId, readAt: null },
      data: { readAt: new Date() },
    });
  }

  async markAllRead(userId: string): Promise<number> {
    const result = await this.prisma.notification.updateMany({
      where: { recipientUserId: userId, readAt: null },
      data: { readAt: new Date() },
    });
    return result.count;
  }

  /**
   * Resolve the channels for a notification, honouring preferences and quiet
   * hours - except for the alerts where silence is the actual hazard.
   */
  private async resolveChannels(
    userId: string,
    input: NotificationInput,
  ): Promise<NotificationChannel[]> {
    if (input.forceChannels?.length) return input.forceChannels;

    const critical =
      input.priority === 'critical' || NotificationsService.ALWAYS_DELIVER.includes(input.type);

    const preference = await this.prisma.notificationPreference.findUnique({
      where: { userId_type: { userId, type: input.type } },
    });

    if (!preference) {
      // No stated preference: in-app always, plus push for anything urgent.
      return critical ? ['in_app', 'push', 'sms'] : ['in_app', 'push'];
    }

    if (!preference.isEnabled && !critical) return ['in_app'];

    const channels = preference.channels as NotificationChannel[];
    if (critical) return [...new Set<NotificationChannel>(['in_app', ...channels])];

    if (this.isQuietHours(preference.quietHoursStart, preference.quietHoursEnd)) {
      // Hold the noisy channels; the in-app record is still written so nothing
      // is lost, it simply waits until the user looks.
      return ['in_app'];
    }

    return channels.length > 0 ? channels : ['in_app'];
  }

  /** Handles windows that wrap past midnight, e.g. 22:00 to 07:00. */
  private isQuietHours(start: string | null, end: string | null): boolean {
    if (!start || !end) return false;
    const now = new Date();
    const minutes = now.getHours() * 60 + now.getMinutes();
    const toMinutes = (value: string) => {
      const [h, m] = value.split(':').map(Number);
      return h * 60 + m;
    };
    const from = toMinutes(start);
    const to = toMinutes(end);
    return from <= to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
  }
}

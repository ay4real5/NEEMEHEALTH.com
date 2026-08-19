import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { PrismaService } from '../../common/services/prisma.service';
import { EmailChannel } from './channels/email.channel';
import { PushChannel } from './channels/push.channel';
import { SmsChannel } from './channels/sms.channel';

interface DeliveryJob {
  deliveryId: string;
  notificationId: string;
}

/**
 * Delivers a queued notification on one channel.
 *
 * Each delivery row is its own job, so a Twilio outage retries SMS without
 * re-sending the email that already went out. BullMQ handles the backoff; the
 * attempt count is mirrored onto the row so a human can see it without
 * inspecting the queue.
 */
@Processor('notification-queue')
export class NotificationProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sms: SmsChannel,
    private readonly email: EmailChannel,
    private readonly push: PushChannel,
  ) {
    super();
  }

  async process(job: Job<DeliveryJob>): Promise<void> {
    const delivery = await this.prisma.notificationDelivery.findUnique({
      where: { id: job.data.deliveryId },
      include: { notification: { include: { recipient: true } } },
    });

    if (!delivery) return;
    if (delivery.status === 'sent' || delivery.status === 'delivered') return;

    const { notification } = delivery;
    const recipient = notification.recipient;

    await this.prisma.notificationDelivery.update({
      where: { id: delivery.id },
      data: { attemptCount: { increment: 1 } },
    });

    try {
      let providerMessageId: string | null = null;

      switch (delivery.channel) {
        case 'sms':
          if (!recipient.phone) throw new Error('Recipient has no phone number.');
          providerMessageId = await this.sms.send(recipient.phone, notification.title, notification.body);
          break;
        case 'email':
          providerMessageId = await this.email.send(
            recipient.email,
            notification.title,
            notification.body,
            notification.actionUrl,
          );
          break;
        case 'push':
          if (!recipient.pushToken) throw new Error('Recipient has no push token.');
          providerMessageId = await this.push.send(
            recipient.pushToken,
            notification.title,
            notification.body,
            notification.actionUrl,
          );
          break;
        default:
          return;
      }

      await this.prisma.notificationDelivery.update({
        where: { id: delivery.id },
        data: { status: 'sent', sentAt: new Date(), providerMessageId },
      });
    } catch (error) {
      const message = (error as Error).message;
      await this.prisma.notificationDelivery.update({
        where: { id: delivery.id },
        data: { status: 'failed', failedAt: new Date(), errorMessage: message.slice(0, 500) },
      });
      this.logger.warn(`Delivery ${delivery.id} on ${delivery.channel} failed: ${message}`);
      // Rethrow so BullMQ retries with backoff.
      throw error;
    }
  }
}

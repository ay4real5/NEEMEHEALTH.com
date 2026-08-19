import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { NotificationProcessor } from './notification.processor';
import { SmsChannel } from './channels/sms.channel';
import { EmailChannel } from './channels/email.channel';
import { PushChannel } from './channels/push.channel';

@Module({
  imports: [BullModule.registerQueue({ name: 'notification-queue' })],
  controllers: [NotificationsController],
  providers: [NotificationsService, NotificationProcessor, SmsChannel, EmailChannel, PushChannel],
  exports: [NotificationsService],
})
export class NotificationsModule {}

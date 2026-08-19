import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { CredentialsService } from './credentials.service';
import { StaffController } from './staff.controller';
import { StaffService } from './staff.service';

@Module({
  imports: [NotificationsModule],
  controllers: [StaffController],
  providers: [StaffService, CredentialsService],
  exports: [StaffService, CredentialsService],
})
export class StaffModule {}

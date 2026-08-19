import { Module } from '@nestjs/common';
import { EvvModule } from '../evv/evv.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ConflictDetectorService } from './conflict-detector.service';
import { OpenShiftsService } from './open-shifts.service';
import { SchedulingController } from './scheduling.controller';
import { SchedulingService } from './scheduling.service';

@Module({
  imports: [EvvModule, NotificationsModule],
  controllers: [SchedulingController],
  providers: [SchedulingService, ConflictDetectorService, OpenShiftsService],
  exports: [SchedulingService, ConflictDetectorService],
})
export class SchedulingModule {}

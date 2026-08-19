import { Module } from '@nestjs/common';
import { EvvModule } from '../evv/evv.module';
import { IvrFlowService } from './ivr-flow.service';
import { TelephonyController } from './telephony.controller';

@Module({
  imports: [EvvModule],
  controllers: [TelephonyController],
  providers: [IvrFlowService],
})
export class TelephonyModule {}

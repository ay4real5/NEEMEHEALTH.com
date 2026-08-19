import { Module } from '@nestjs/common';
import { BillingController } from './billing.controller';
import { ClaimsService } from './claims.service';
import { PreBillingService } from './pre-billing.service';
import { Edi837Generator } from './edi/edi-837.generator';
import { Edi835Parser } from './edi/edi-835.parser';

@Module({
  controllers: [BillingController],
  providers: [ClaimsService, PreBillingService, Edi837Generator, Edi835Parser],
  exports: [ClaimsService, PreBillingService, Edi837Generator, Edi835Parser],
})
export class BillingModule {}

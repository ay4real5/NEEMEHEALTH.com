import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsString, IsUUID } from 'class-validator';
import type { AuthenticatedUser } from '@alora/shared';
import { AUDIT_ACTIONS, PERMISSIONS } from '@alora/shared';
import { Audit } from '../../common/decorators/audit-log.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ClaimsService } from './claims.service';
import { PreBillingService } from './pre-billing.service';

class CreateClaimDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(200)
  @IsUUID('4', { each: true })
  visitIds!: string[];
}

class PostRemittanceDto {
  /** Raw X12 835 content, as received from the clearinghouse. */
  @IsString()
  edi!: string;
}

@ApiTags('billing')
@Controller('billing')
export class BillingController {
  constructor(
    private readonly claims: ClaimsService,
    private readonly preBilling: PreBillingService,
  ) {}

  @Get('pre-billing/:visitId')
  @RequirePermissions(PERMISSIONS.BILLING_READ)
  @ApiOperation({ summary: 'Run pre-billing QA against one visit' })
  checkVisit(
    @Param('visitId', ParseUUIDPipe) visitId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.preBilling.checkVisit(user.agencyId, visitId);
  }

  @Post('pre-billing/batch')
  @RequirePermissions(PERMISSIONS.BILLING_READ)
  @ApiOperation({ summary: 'Run pre-billing QA across a batch of visits' })
  checkBatch(@Body() dto: CreateClaimDto, @CurrentUser() user: AuthenticatedUser) {
    return this.preBilling.checkBatch(user.agencyId, dto.visitIds);
  }

  @Post('claims')
  @RequirePermissions(PERMISSIONS.CLAIMS_CREATE)
  @Audit(AUDIT_ACTIONS.CREATE_CLAIM, 'claims')
  @ApiOperation({ summary: 'Build a claim from visits; 409 if QA blocks any' })
  create(@Body() dto: CreateClaimDto, @CurrentUser() user: AuthenticatedUser) {
    return this.claims.createFromVisits(user.agencyId, dto.visitIds, user.id);
  }

  @Post('claims/:id/edi')
  @RequirePermissions(PERMISSIONS.CLAIMS_APPROVE)
  @Audit(AUDIT_ACTIONS.SUBMIT_CLAIM, 'claims')
  @ApiOperation({ summary: 'Generate the X12 837 for a claim' })
  generateEdi(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.claims.generateEdi(user.agencyId, id, user.id);
  }

  @Post('remittances')
  @RequirePermissions(PERMISSIONS.PAYMENTS_CREATE)
  @Audit(AUDIT_ACTIONS.POST_PAYMENT, 'remittances')
  @ApiOperation({ summary: 'Parse and post an X12 835 remittance' })
  postRemittance(@Body() dto: PostRemittanceDto, @CurrentUser() user: AuthenticatedUser) {
    return this.claims.postRemittance(user.agencyId, dto.edi, user.id);
  }
}

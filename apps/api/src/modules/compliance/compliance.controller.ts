import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@alora/shared';
import { PERMISSIONS } from '@alora/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { DateRangeDto } from '../../common/dto/date-range.dto';
import { ComplianceService } from './compliance.service';

@ApiTags('compliance')
@Controller('compliance')
export class ComplianceController {
  constructor(private readonly compliance: ComplianceService) {}

  @Get('overview')
  @RequirePermissions(PERMISSIONS.COMPLIANCE_READ)
  @ApiOperation({ summary: 'Survey-readiness findings across credentials, docs, and EVV' })
  overview(@CurrentUser() user: AuthenticatedUser) {
    return this.compliance.overview(user.agencyId);
  }

  @Get('patients/:id/access-history')
  @RequirePermissions(PERMISSIONS.AUDIT_LOGS_READ)
  @ApiOperation({ summary: 'Accounting of disclosures for one patient (45 CFR 164.528)' })
  accessHistory(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() range: DateRangeDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.compliance.patientAccessHistory(
      user.agencyId,
      id,
      new Date(range.from),
      new Date(range.to),
      user.id,
    );
  }

  @Get('high-risk-activity')
  @RequirePermissions(PERMISSIONS.AUDIT_LOGS_READ)
  @ApiOperation({ summary: 'Exports, bulk updates, role changes, and audit-log reads' })
  highRisk(@Query() range: DateRangeDto, @CurrentUser() user: AuthenticatedUser) {
    return this.compliance.highRiskActivity(
      user.agencyId,
      new Date(range.from),
      new Date(range.to),
      user.id,
    );
  }
}

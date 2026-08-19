import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@alora/shared';
import { PERMISSIONS } from '@alora/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { DateRangeDto } from '../../common/dto/date-range.dto';
import { ReportsService } from './reports.service';

@ApiTags('reports')
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('dashboard')
  @RequirePermissions(PERMISSIONS.REPORTS_READ)
  @ApiOperation({ summary: 'Headline metrics for the admin dashboard' })
  dashboard(@CurrentUser() user: AuthenticatedUser) {
    return this.reports.dashboard(user.agencyId);
  }

  @Get('census')
  @RequirePermissions(PERMISSIONS.REPORTS_READ)
  @ApiOperation({ summary: 'Active census with payer mix' })
  census(@CurrentUser() user: AuthenticatedUser) {
    return this.reports.census(user.agencyId, user.id);
  }

  @Get('ar-aging')
  @RequirePermissions(PERMISSIONS.REPORTS_READ)
  @ApiOperation({ summary: 'Accounts receivable aged into standard buckets' })
  arAging(@CurrentUser() user: AuthenticatedUser) {
    return this.reports.arAging(user.agencyId, user.id);
  }

  @Get('staff-productivity')
  @RequirePermissions(PERMISSIONS.REPORTS_READ)
  @ApiOperation({ summary: 'Visits and completion rate per clinician' })
  staffProductivity(@Query() range: DateRangeDto, @CurrentUser() user: AuthenticatedUser) {
    return this.reports.staffProductivity(
      user.agencyId,
      new Date(range.from),
      new Date(range.to),
      user.id,
    );
  }
}

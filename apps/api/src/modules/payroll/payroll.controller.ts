import { Controller, Get, Header, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@alora/shared';
import { PERMISSIONS } from '@alora/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { PayrollService } from './payroll.service';

@ApiTags('payroll')
@Controller('payroll')
export class PayrollController {
  constructor(private readonly payroll: PayrollService) {}

  @Post('periods/:id/calculate')
  @RequirePermissions(PERMISSIONS.PAYROLL_UPDATE)
  @ApiOperation({ summary: 'Calculate pay lines from verified EVV records' })
  calculate(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.payroll.calculate(user.agencyId, id, user.id);
  }

  @Get('periods/:id/summary')
  @RequirePermissions(PERMISSIONS.PAYROLL_READ)
  @ApiOperation({ summary: 'Per-staff gross pay summary for a period' })
  summary(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.payroll.summary(user.agencyId, id);
  }

  @Post('periods/:id/approve')
  @RequirePermissions(PERMISSIONS.PAYROLL_APPROVE)
  @ApiOperation({ summary: 'Approve a calculated pay period' })
  approve(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.payroll.approve(user.agencyId, id, user.id);
  }

  @Get('periods/:id/export.csv')
  @RequirePermissions(PERMISSIONS.PAYROLL_EXPORT)
  @Header('Content-Type', 'text/csv')
  @Header('Content-Disposition', 'attachment; filename="payroll.csv"')
  @ApiOperation({ summary: 'Export the period as CSV for ADP, Gusto, or QuickBooks' })
  exportCsv(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.payroll.exportCsv(user.agencyId, id, user.id);
  }
}

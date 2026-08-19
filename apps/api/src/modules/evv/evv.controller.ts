import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@alora/shared';
import { AUDIT_ACTIONS, PERMISSIONS } from '@alora/shared';
import { Audit } from '../../common/decorators/audit-log.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { DateRangeDto } from '../../common/dto/date-range.dto';
import { AmendEvvDto, ClockInDto, ClockOutDto, VerifyEvvDto } from './dto/clock.dto';
import { EvvService } from './evv.service';
import { LiveMonitorService } from './live-monitor.service';

@ApiTags('evv')
@Controller('evv')
export class EvvController {
  constructor(
    private readonly evv: EvvService,
    private readonly liveMonitor: LiveMonitorService,
  ) {}

  @Post('clock-in')
  @RequirePermissions(PERMISSIONS.EVV_CREATE)
  @Audit(AUDIT_ACTIONS.EVV_CLOCK_IN, 'evv_records')
  @ApiOperation({ summary: 'Clock in to a visit (idempotent on idempotencyKey)' })
  clockIn(@Body() dto: ClockInDto, @CurrentUser() user: AuthenticatedUser) {
    return this.evv.clockIn(dto, this.actor(user));
  }

  @Post('clock-out')
  @RequirePermissions(PERMISSIONS.EVV_CREATE)
  @Audit(AUDIT_ACTIONS.EVV_CLOCK_OUT, 'evv_records')
  @ApiOperation({ summary: 'Clock out of a visit' })
  clockOut(@Body() dto: ClockOutDto, @CurrentUser() user: AuthenticatedUser) {
    return this.evv.clockOut(dto, this.actor(user));
  }

  @Patch(':id/amend')
  @RequirePermissions(PERMISSIONS.EVV_UPDATE)
  @Audit(AUDIT_ACTIONS.EVV_EDIT, 'evv_records')
  @ApiOperation({ summary: 'Correct a clocked time; the prior value is retained' })
  amend(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AmendEvvDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.evv.amend(
      id,
      {
        clockInTime: dto.clockInTime ? new Date(dto.clockInTime) : undefined,
        clockOutTime: dto.clockOutTime ? new Date(dto.clockOutTime) : undefined,
        reason: dto.reason,
      },
      this.actor(user),
    );
  }

  @Post(':id/verify')
  @RequirePermissions(PERMISSIONS.EVV_APPROVE)
  @Audit(AUDIT_ACTIONS.EVV_VERIFY, 'evv_records')
  @ApiOperation({ summary: 'Supervisor sign-off that clears an EVV exception' })
  verify(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VerifyEvvDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.evv.verify(id, dto.note, this.actor(user));
  }

  @Get('live')
  @RequirePermissions(PERMISSIONS.LIVE_MONITOR_READ)
  @ApiOperation({ summary: 'Current visit board: in progress, late, and no-shows' })
  live(@CurrentUser() user: AuthenticatedUser) {
    return this.liveMonitor.board(user.agencyId);
  }

  @Get('compliance')
  @RequirePermissions(PERMISSIONS.EVV_READ)
  @ApiOperation({ summary: 'EVV capture rate and exception counts for a period' })
  compliance(@Query() range: DateRangeDto, @CurrentUser() user: AuthenticatedUser) {
    return this.evv.complianceStats(user.agencyId, new Date(range.from), new Date(range.to));
  }

  private actor(user: AuthenticatedUser) {
    return {
      userId: user.id,
      agencyId: user.agencyId,
      // Absent for supervisors and office staff, which is what allows them to
      // amend a record they did not create.
      staffProfileId: user.staffProfileId,
    };
  }
}

import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthenticatedUser } from '@alora/shared';
import { AUDIT_ACTIONS, PERMISSIONS } from '@alora/shared';
import { Audit } from '../../common/decorators/audit-log.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { CancelVisitDto, CreateVisitDto, ListVisitsDto, UpdateVisitDto } from './dto/visit.dto';
import { CreateRecurrenceDto } from './dto/recurrence.dto';
import { OpenShiftsService } from './open-shifts.service';
import { SchedulingService } from './scheduling.service';

@ApiTags('scheduling')
@Controller('scheduling')
export class SchedulingController {
  constructor(
    private readonly scheduling: SchedulingService,
    private readonly openShifts: OpenShiftsService,
  ) {}

  @Get('visits')
  @RequirePermissions(PERMISSIONS.SCHEDULING_READ)
  @ApiOperation({ summary: 'List visits with filters' })
  list(@Query() query: ListVisitsDto, @CurrentUser() user: AuthenticatedUser) {
    return this.scheduling.list(user.agencyId, query);
  }

  @Get('visits/:id')
  @RequirePermissions(PERMISSIONS.SCHEDULING_READ)
  @Audit(AUDIT_ACTIONS.VIEW_CLINICAL_RECORD, 'visits')
  @ApiOperation({ summary: 'Get one visit with its documentation' })
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.scheduling.findOne(user.agencyId, id);
  }

  @Post('visits/check-conflicts')
  @RequirePermissions(PERMISSIONS.SCHEDULING_READ)
  @ApiOperation({ summary: 'Dry-run the conflict checks without creating a visit' })
  checkConflicts(@Body() dto: CreateVisitDto, @CurrentUser() user: AuthenticatedUser) {
    return this.scheduling.checkConflicts(user.agencyId, dto);
  }

  @Post('visits')
  @RequirePermissions(PERMISSIONS.SCHEDULING_CREATE)
  @ApiOperation({ summary: 'Schedule a visit; 409 lists any blocking conflicts' })
  create(
    @Body() dto: CreateVisitDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.scheduling.create(dto, this.actor(user, req));
  }

  @Patch('visits/:id')
  @RequirePermissions(PERMISSIONS.SCHEDULING_UPDATE)
  @ApiOperation({ summary: 'Update a scheduled visit' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateVisitDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.scheduling.update(id, dto, this.actor(user, req));
  }

  @Delete('visits/:id')
  @RequirePermissions(PERMISSIONS.SCHEDULING_DELETE)
  @ApiOperation({ summary: 'Cancel a visit (never hard-deleted)' })
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelVisitDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.scheduling.cancel(id, dto.reason, this.actor(user, req));
  }

  @Post('recurrences')
  @RequirePermissions(PERMISSIONS.SCHEDULING_CREATE)
  @ApiOperation({ summary: 'Create a recurring visit rule and generate its visits' })
  createRecurrence(
    @Body() dto: CreateRecurrenceDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.scheduling.createRecurrence(dto, this.actor(user, req));
  }

  @Get('open-shifts')
  @RequirePermissions(PERMISSIONS.OPEN_SHIFTS_READ)
  @ApiOperation({ summary: 'List open shifts; caregivers see only ones they qualify for' })
  listOpenShifts(@CurrentUser() user: AuthenticatedUser) {
    return this.openShifts.list(user);
  }

  @Post('open-shifts/:id/claim')
  @RequirePermissions(PERMISSIONS.OPEN_SHIFTS_UPDATE)
  @Audit(AUDIT_ACTIONS.CLAIM_OPEN_SHIFT, 'open_shifts')
  @ApiOperation({ summary: 'Claim an open shift' })
  claim(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.openShifts.claim(id, user);
  }

  @Post('open-shifts/:id/assign')
  @RequirePermissions(PERMISSIONS.OPEN_SHIFTS_APPROVE)
  @Audit(AUDIT_ACTIONS.ASSIGN_STAFF, 'open_shifts')
  @ApiOperation({ summary: 'Approve a claim and assign the shift' })
  assign(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.openShifts.assign(id, this.actor(user, req));
  }

  private actor(user: AuthenticatedUser, req: Request) {
    return { userId: user.id, agencyId: user.agencyId, ipAddress: req.ip };
  }
}

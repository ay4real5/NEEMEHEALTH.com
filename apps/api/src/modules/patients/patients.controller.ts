import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@alora/shared';
import { AUDIT_ACTIONS, PERMISSIONS } from '@alora/shared';
import { Audit } from '../../common/decorators/audit-log.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { CreatePatientDto, ListPatientsDto, UpdatePatientDto } from './dto/patient.dto';
import { PatientsService } from './patients.service';

@ApiTags('patients')
@Controller('patients')
export class PatientsController {
  constructor(private readonly patients: PatientsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.PATIENTS_READ)
  @ApiOperation({ summary: 'List patients; clinicians see only their caseload' })
  list(@Query() query: ListPatientsDto, @CurrentUser() user: AuthenticatedUser) {
    return this.patients.list(user, query);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.PATIENTS_READ)
  @Audit(AUDIT_ACTIONS.VIEW_PATIENT, 'patients')
  @ApiOperation({ summary: 'Get one patient chart' })
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.patients.findOne(user, id);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.PATIENTS_CREATE)
  @Audit(AUDIT_ACTIONS.CREATE_PATIENT, 'patients')
  @ApiOperation({ summary: 'Admit a patient' })
  create(@Body() dto: CreatePatientDto, @CurrentUser() user: AuthenticatedUser) {
    return this.patients.create(user, dto);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.PATIENTS_UPDATE)
  @Audit(AUDIT_ACTIONS.UPDATE_PATIENT, 'patients')
  @ApiOperation({ summary: 'Update a patient record' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePatientDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.patients.update(user, id, dto);
  }
}

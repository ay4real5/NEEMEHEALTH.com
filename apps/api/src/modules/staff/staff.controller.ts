import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@alora/shared';
import { PERMISSIONS } from '@alora/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { CredentialsService } from './credentials.service';
import { CreateCredentialDto, CreateStaffDto, ListStaffDto, UpdateStaffDto } from './dto/staff.dto';
import { StaffService } from './staff.service';

@ApiTags('staff')
@Controller('staff')
export class StaffController {
  constructor(
    private readonly staff: StaffService,
    private readonly credentials: CredentialsService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.STAFF_READ)
  @ApiOperation({ summary: 'List staff with their compliance status' })
  list(@Query() query: ListStaffDto, @CurrentUser() user: AuthenticatedUser) {
    return this.staff.list(user.agencyId, query);
  }

  @Get('credentials/expiring')
  @RequirePermissions(PERMISSIONS.CREDENTIALS_READ)
  @ApiOperation({ summary: 'Agency-wide credentials expiring within N days' })
  expiring(@Query('days') days: string, @CurrentUser() user: AuthenticatedUser) {
    return this.credentials.expiringAcrossAgency(user.agencyId, Number(days) || 30);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.STAFF_READ)
  @ApiOperation({ summary: 'Get one staff profile' })
  findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.staff.findOne(user.agencyId, id);
  }

  @Get(':id/credentials')
  @RequirePermissions(PERMISSIONS.CREDENTIALS_READ)
  @ApiOperation({ summary: 'Credentials for one staff member with derived status' })
  listCredentials(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.credentials.listForStaff(user.agencyId, id);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.STAFF_CREATE)
  @ApiOperation({ summary: 'Create a clinical staff profile for an existing user' })
  create(@Body() dto: CreateStaffDto, @CurrentUser() user: AuthenticatedUser) {
    return this.staff.create(user.agencyId, dto, user.id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.STAFF_UPDATE)
  @ApiOperation({ summary: 'Update a staff profile' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStaffDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.staff.update(user.agencyId, id, dto, user.id);
  }

  @Post(':id/credentials')
  @RequirePermissions(PERMISSIONS.CREDENTIALS_CREATE)
  @ApiOperation({ summary: 'Record a credential for a staff member' })
  addCredential(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateCredentialDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.credentials.create(user.agencyId, id, dto, user.id);
  }
}

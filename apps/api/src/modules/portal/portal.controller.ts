import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '@alora/shared';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { PortalService } from './portal.service';

/**
 * Patient portal. Every route is scoped to the signed-in patient - there is
 * deliberately no id parameter anywhere in this controller.
 */
@ApiTags('portal')
@Roles('patient')
@Controller('portal')
export class PortalController {
  constructor(private readonly portal: PortalService) {}

  @Get('me')
  @ApiOperation({ summary: 'The signed-in patient profile' })
  me(@CurrentUser() user: AuthenticatedUser) {
    return this.portal.me(user);
  }

  @Get('visits/upcoming')
  @ApiOperation({ summary: 'Upcoming scheduled visits' })
  upcoming(@CurrentUser() user: AuthenticatedUser) {
    return this.portal.upcomingVisits(user);
  }

  @Get('visits/history')
  @ApiOperation({ summary: 'Completed visit history' })
  history(@CurrentUser() user: AuthenticatedUser) {
    return this.portal.visitHistory(user);
  }

  @Get('care-plan')
  @ApiOperation({ summary: 'Goals and visit frequency from the signed care plan' })
  carePlan(@CurrentUser() user: AuthenticatedUser) {
    return this.portal.carePlan(user);
  }

  @Get('documents')
  @ApiOperation({ summary: 'Documents shared with the patient' })
  documents(@CurrentUser() user: AuthenticatedUser) {
    return this.portal.documents(user);
  }
}

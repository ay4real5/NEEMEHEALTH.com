import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import type { AuthenticatedUser } from '@alora/shared';
import { PERMISSIONS } from '@alora/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { MessagingService } from './messaging.service';

class CreateThreadDto {
  @IsOptional() @IsString() @MaxLength(255) subject?: string;

  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('4', { each: true })
  participantIds!: string[];

  /** Tagging a thread with a patient makes reading it auditable chart access. */
  @IsOptional() @IsUUID() patientId?: string;
}

class SendMessageDto {
  @IsString() @MaxLength(5000) body!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsUUID('4', { each: true })
  attachmentIds?: string[];
}

@ApiTags('messaging')
@Controller('messaging')
export class MessagingController {
  constructor(private readonly messaging: MessagingService) {}

  @Get('threads')
  @RequirePermissions(PERMISSIONS.MESSAGES_READ)
  @ApiOperation({ summary: 'List conversations the user participates in' })
  listThreads(@CurrentUser() user: AuthenticatedUser) {
    return this.messaging.listThreads(user);
  }

  @Post('threads')
  @RequirePermissions(PERMISSIONS.MESSAGES_CREATE)
  @ApiOperation({ summary: 'Start a conversation' })
  createThread(@Body() dto: CreateThreadDto, @CurrentUser() user: AuthenticatedUser) {
    return this.messaging.createThread(user, dto);
  }

  @Get('threads/:id/messages')
  @RequirePermissions(PERMISSIONS.MESSAGES_READ)
  @ApiOperation({ summary: 'Read a conversation' })
  listMessages(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.messaging.listMessages(user, id);
  }

  @Post('threads/:id/messages')
  @RequirePermissions(PERMISSIONS.MESSAGES_CREATE)
  @ApiOperation({ summary: 'Post a message to a conversation' })
  send(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendMessageDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.messaging.sendMessage(user, id, dto.body, dto.attachmentIds ?? []);
  }
}

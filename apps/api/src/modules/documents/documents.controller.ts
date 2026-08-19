import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';
import type { AuthenticatedUser } from '@alora/shared';
import { PERMISSIONS } from '@alora/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { DocumentsService } from './documents.service';

class RequestUploadDto {
  @IsString() @MaxLength(255) fileName!: string;
  @IsString() @MaxLength(100) mimeType!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(26_214_400)
  sizeBytes!: number;

  @IsString() @MaxLength(50) category!: string;

  @IsIn(['patient', 'staff', 'visit', 'claim', 'agency'])
  ownerType!: 'patient' | 'staff' | 'visit' | 'claim' | 'agency';

  @IsUUID() ownerId!: string;

  @IsOptional() @IsBoolean() containsPhi?: boolean;
}

class ConfirmUploadDto {
  @IsString() @MaxLength(64) checksumSha256!: string;
}

class VoidDocumentDto {
  @IsString() @MaxLength(500) reason!: string;
}

@ApiTags('documents')
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.DOCUMENTS_READ)
  @ApiOperation({ summary: 'List documents attached to a record' })
  list(
    @Query('ownerType') ownerType: string,
    @Query('ownerId', ParseUUIDPipe) ownerId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.documents.listForOwner(user, ownerType, ownerId);
  }

  @Post('upload-url')
  @RequirePermissions(PERMISSIONS.DOCUMENTS_CREATE)
  @ApiOperation({ summary: 'Get a pre-signed URL; the file goes straight to S3' })
  requestUpload(@Body() dto: RequestUploadDto, @CurrentUser() user: AuthenticatedUser) {
    return this.documents.requestUpload(user, dto);
  }

  @Post(':id/confirm')
  @RequirePermissions(PERMISSIONS.DOCUMENTS_CREATE)
  @ApiOperation({ summary: 'Confirm an upload and record its checksum' })
  confirm(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConfirmUploadDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.documents.confirmUpload(user, id, dto.checksumSha256);
  }

  @Get(':id/download-url')
  @RequirePermissions(PERMISSIONS.DOCUMENTS_READ)
  @ApiOperation({ summary: 'Get a short-lived download URL; the access is audited' })
  download(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.documents.requestDownload(user, id);
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.DOCUMENTS_DELETE)
  @ApiOperation({ summary: 'Void a document (never hard-deleted)' })
  voidDocument(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoidDocumentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.documents.void(user, id, dto.reason);
  }
}

import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'crypto';
import { AUDIT_ACTIONS, type AuthenticatedUser } from '@alora/shared';
import { AuditService } from '../../common/services/audit.service';
import { PrismaService } from '../../common/services/prisma.service';

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/heic',
  'image/tiff',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
]);

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/**
 * Clinical and administrative document storage.
 *
 * Files never pass through the API. The client asks for a pre-signed URL, PUTs
 * straight to S3, and confirms - which keeps PHI out of application logs and
 * off the app servers entirely, and means a 40 MB wound-care photo does not
 * occupy a Node process.
 *
 * Download URLs are short-lived by design. A permanent link to a PHI document
 * is a permanent disclosure to anyone who ever sees the URL.
 */
@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);
  private readonly s3: S3Client;
  private readonly bucket: string;
  private readonly urlTtl: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {
    this.bucket = this.config.get<string>('s3.bucket', '');
    this.urlTtl = this.config.get<number>('s3.signedUrlTtlSeconds', 300);
    this.s3 = new S3Client({
      region: this.config.get<string>('s3.region', 'us-east-1'),
      credentials: this.config.get<string>('s3.accessKeyId')
        ? {
            accessKeyId: this.config.get<string>('s3.accessKeyId')!,
            secretAccessKey: this.config.get<string>('s3.secretAccessKey')!,
          }
        : undefined,
    });
  }

  async requestUpload(
    user: AuthenticatedUser,
    input: {
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      category: string;
      ownerType: string;
      ownerId: string;
      containsPhi?: boolean;
    },
  ) {
    if (!ALLOWED_MIME_TYPES.has(input.mimeType)) {
      throw new BadRequestException(`Files of type ${input.mimeType} are not accepted.`);
    }
    if (input.sizeBytes > MAX_UPLOAD_BYTES) {
      throw new BadRequestException('The file exceeds the 25 MB limit.');
    }

    // Tenant id leads the key, so a bucket policy can enforce isolation and a
    // lifecycle rule can act per agency.
    const storageKey = `${user.agencyId}/${input.ownerType}/${input.ownerId}/${randomUUID()}-${this.sanitizeFileName(input.fileName)}`;

    const document = await this.prisma.storedDocument.create({
      data: {
        agencyId: user.agencyId,
        category: input.category,
        status: 'uploaded',
        fileName: input.fileName,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        storageKey,
        // Filled in on confirm, once the client reports what it actually sent.
        checksumSha256: '',
        ownerType: input.ownerType,
        ownerId: input.ownerId,
        uploadedById: user.id,
        containsPhi: input.containsPhi ?? true,
      },
    });

    const uploadUrl = await getSignedUrl(
      this.s3,
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: storageKey,
        ContentType: input.mimeType,
        // Server-side encryption at rest, on every object without exception.
        ServerSideEncryption: 'AES256',
      }),
      { expiresIn: this.urlTtl },
    );

    await this.audit.record({
      agencyId: user.agencyId,
      userId: user.id,
      action: AUDIT_ACTIONS.UPLOAD_DOCUMENT,
      resourceType: 'documents',
      resourceId: document.id,
      details: { category: input.category, ownerType: input.ownerType },
    });

    return {
      documentId: document.id,
      uploadUrl,
      storageKey,
      expiresAt: new Date(Date.now() + this.urlTtl * 1000).toISOString(),
      requiredHeaders: {
        'Content-Type': input.mimeType,
        'x-amz-server-side-encryption': 'AES256',
      },
    };
  }

  async confirmUpload(user: AuthenticatedUser, documentId: string, checksumSha256: string) {
    const document = await this.prisma.storedDocument.findFirst({
      where: { id: documentId, agencyId: user.agencyId },
    });
    if (!document) throw new NotFoundException('Document not found.');

    return this.prisma.storedDocument.update({
      where: { id: documentId },
      data: { checksumSha256 },
    });
  }

  /**
   * Issue a short-lived download URL. Every download is audited by document
   * id and user - this is the trail that answers "who took a copy".
   */
  async requestDownload(user: AuthenticatedUser, documentId: string) {
    const document = await this.prisma.storedDocument.findFirst({
      where: { id: documentId, agencyId: user.agencyId },
    });
    if (!document) throw new NotFoundException('Document not found.');
    if (document.status === 'void') {
      throw new BadRequestException('This document has been voided.');
    }

    const url = await getSignedUrl(
      this.s3,
      new GetObjectCommand({ Bucket: this.bucket, Key: document.storageKey }),
      { expiresIn: this.urlTtl },
    );

    await this.audit.record({
      agencyId: user.agencyId,
      userId: user.id,
      action: AUDIT_ACTIONS.DOWNLOAD_DOCUMENT,
      resourceType: 'documents',
      resourceId: documentId,
      details: { containsPhi: document.containsPhi, category: document.category },
    });

    return {
      url,
      fileName: document.fileName,
      expiresAt: new Date(Date.now() + this.urlTtl * 1000).toISOString(),
    };
  }

  async listForOwner(user: AuthenticatedUser, ownerType: string, ownerId: string) {
    return this.prisma.storedDocument.findMany({
      where: { agencyId: user.agencyId, ownerType, ownerId, status: { not: 'void' } },
      select: {
        id: true,
        category: true,
        status: true,
        fileName: true,
        mimeType: true,
        sizeBytes: true,
        version: true,
        containsPhi: true,
        createdAt: true,
        uploadedBy: { select: { firstName: true, lastName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Voided, never deleted: the record that a document existed must survive. */
  async void(user: AuthenticatedUser, documentId: string, reason: string) {
    const document = await this.prisma.storedDocument.findFirst({
      where: { id: documentId, agencyId: user.agencyId },
    });
    if (!document) throw new NotFoundException('Document not found.');

    const voided = await this.prisma.storedDocument.update({
      where: { id: documentId },
      data: { status: 'void' },
    });

    await this.audit.record({
      agencyId: user.agencyId,
      userId: user.id,
      action: AUDIT_ACTIONS.DELETE_DOCUMENT,
      resourceType: 'documents',
      resourceId: documentId,
      details: { reason },
    });

    return voided;
  }

  private sanitizeFileName(fileName: string): string {
    return fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100);
  }
}

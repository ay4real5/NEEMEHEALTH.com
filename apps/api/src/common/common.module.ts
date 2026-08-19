import { Global, Module } from '@nestjs/common';
import { AuditService } from './services/audit.service';
import { EncryptionService } from './services/encryption.service';
import { PrismaService } from './services/prisma.service';
import { RedisService } from './services/redis.service';

/**
 * Infrastructure every feature module needs. Global so modules do not each
 * re-import the database, cache, audit trail, and encryption.
 */
@Global()
@Module({
  providers: [PrismaService, RedisService, EncryptionService, AuditService],
  exports: [PrismaService, RedisService, EncryptionService, AuditService],
})
export class CommonModule {}

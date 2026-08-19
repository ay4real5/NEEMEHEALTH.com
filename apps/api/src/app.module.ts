import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { BullModule } from '@nestjs/bullmq';

import configuration from './config/configuration';
import { validateConfig } from './config/validate-config';
import { CommonModule } from './common/common.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RbacGuard } from './common/guards/rbac.guard';
import { HipaaSessionGuard } from './common/guards/hipaa-session.guard';
import { AuditLogInterceptor } from './common/interceptors/audit-log.interceptor';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';
import { CorrelationIdMiddleware } from './common/middleware/correlation-id.middleware';
import { HipaaAuditMiddleware } from './common/middleware/hipaa-audit.middleware';

import { AuthModule } from './modules/auth/auth.module';
import { BillingModule } from './modules/billing/billing.module';
import { ComplianceModule } from './modules/compliance/compliance.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { EvvModule } from './modules/evv/evv.module';
import { HealthModule } from './modules/health/health.module';
import { MessagingModule } from './modules/messaging/messaging.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PatientsModule } from './modules/patients/patients.module';
import { PayrollModule } from './modules/payroll/payroll.module';
import { PortalModule } from './modules/portal/portal.module';
import { ReportsModule } from './modules/reports/reports.module';
import { SchedulingModule } from './modules/scheduling/scheduling.module';
import { StaffModule } from './modules/staff/staff.module';
import { TelephonyModule } from './modules/telephony/telephony.module';
import { UsersModule } from './modules/users/users.module';

/**
 * Modular monolith. Every module is a clean boundary with its own controller,
 * service, and DTOs, but they deploy as one process and talk through direct
 * injection - so there is no distributed transaction to reason about while the
 * product is still one deployable. The boundaries are where the seams would be
 * if that changes.
 *
 * The security posture is set here, globally and by default:
 *  - JwtAuthGuard: authenticated unless a route opts out with @Public()
 *  - HipaaSessionGuard: idle-session timeout
 *  - RbacGuard: permission checks
 *  - ThrottlerGuard: rate limiting
 *
 * Guard order matters. Authentication resolves the principal, the session
 * guard ages it out, and only then are permissions evaluated.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validate: validateConfig,
      envFilePath: ['.env.local', '.env', '../../.env'],
      cache: true,
    }),

    ThrottlerModule.forRoot([
      { name: 'default', ttl: 60_000, limit: 120 },
      // A second, longer window catches slow-and-steady scraping that a
      // per-minute limit alone would let through.
      { name: 'sustained', ttl: 3_600_000, limit: 2_000 },
    ]),

    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: {
          host: config.get<string>('redis.host'),
          port: config.get<number>('redis.port'),
          password: config.get<string>('redis.password') || undefined,
        },
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 5_000 },
          removeOnComplete: { age: 86_400, count: 1_000 },
          // Failed jobs are kept long enough to investigate: a claim that
          // failed to submit is a revenue problem, not just a log line.
          removeOnFail: { age: 604_800 },
        },
      }),
    }),

    ScheduleModule.forRoot(),

    CommonModule,
    HealthModule,
    AuthModule,
    UsersModule,
    PatientsModule,
    StaffModule,
    SchedulingModule,
    EvvModule,
    BillingModule,
    PayrollModule,
    DocumentsModule,
    NotificationsModule,
    MessagingModule,
    ReportsModule,
    ComplianceModule,
    TelephonyModule,
    PortalModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: HipaaSessionGuard },
    { provide: APP_GUARD, useClass: RbacGuard },
    { provide: APP_INTERCEPTOR, useClass: AuditLogInterceptor },
    { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware, HipaaAuditMiddleware).forRoutes('*');
  }
}

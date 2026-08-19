import { INestApplication, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

/**
 * Prisma client wrapper.
 *
 * Two things happen here that matter beyond plumbing:
 *  - Slow queries are logged. On a dashboard that joins visits, EVV, and staff
 *    across a whole agency, an unindexed predicate shows up as a 4-second page
 *    rather than an error, so it needs to be visible.
 *  - `withAgencyScope` runs work inside a transaction with the tenant id set
 *    as a Postgres session variable, which is what the row-level security
 *    policies read. Service-layer `where: { agencyId }` filters are the first
 *    line of defence; RLS is the one that holds when someone forgets.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  private static readonly SLOW_QUERY_MS = 500;

  constructor() {
    super({
      log: [
        { emit: 'event', level: 'query' },
        { emit: 'event', level: 'warn' },
        { emit: 'event', level: 'error' },
      ],
      errorFormat: 'minimal',
    });
  }

  async onModuleInit(): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (this as any).$on('query', (event: Prisma.QueryEvent) => {
      if (event.duration >= PrismaService.SLOW_QUERY_MS) {
        // The query text can embed PHI in its parameters, so log shape only.
        this.logger.warn(
          `Slow query: ${event.duration}ms - ${event.query.slice(0, 200)}`,
        );
      }
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (this as any).$on('error', (event: Prisma.LogEvent) => {
      this.logger.error(`Database error: ${event.message}`);
    });

    await this.$connect();
    this.logger.log('Database connected');
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  /**
   * Run a unit of work with the tenant id bound to the session, so row-level
   * security policies can enforce isolation independently of the query.
   */
  async withAgencyScope<T>(
    agencyId: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_agency_id', ${agencyId}, true)`;
      return work(tx);
    });
  }

  /** Truncate every table. Test helper - refuses to run outside test env. */
  async truncateAll(): Promise<void> {
    if (process.env.NODE_ENV !== 'test') {
      throw new Error('truncateAll() is only available with NODE_ENV=test.');
    }
    const tables = await this.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tablename NOT LIKE '_prisma%'
    `;
    const list = tables.map((t) => `"public"."${t.tablename}"`).join(', ');
    if (list) {
      await this.$executeRawUnsafe(`TRUNCATE TABLE ${list} CASCADE`);
    }
  }

  enableShutdownHooks(app: INestApplication): void {
    process.on('beforeExit', () => {
      void app.close();
    });
  }
}

import 'reflect-metadata';
import { Logger, ValidationPipe, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import compression from 'compression';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { PrismaService } from './common/services/prisma.service';

async function bootstrap(): Promise<void> {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  const config = app.get(ConfigService);

  const isProduction = config.get<string>('env') === 'production';

  app.use(
    helmet({
      // The API serves JSON, not pages, so the restrictive defaults are fine.
      contentSecurityPolicy: isProduction ? undefined : false,
      // Tell browsers to refuse plain HTTP for a year. PHI over http is a
      // reportable breach, not a downgrade.
      hsts: isProduction ? { maxAge: 31_536_000, includeSubDomains: true, preload: true } : false,
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );
  app.use(compression());

  app.enableCors({
    origin: config.get<string[]>('corsOrigins', []),
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Correlation-Id'],
    exposedHeaders: ['X-Correlation-Id'],
    maxAge: 86_400,
  });

  app.setGlobalPrefix(config.get<string>('globalPrefix', 'api/v1'));
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });

  app.useGlobalPipes(
    new ValidationPipe({
      // Anything not on the DTO is dropped rather than passed to Prisma -
      // this is what stops a client setting `agencyId` or `role` by hand.
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
      // Validation messages can echo submitted values, which for a patient
      // search means PHI in an error body and a log.
      disableErrorMessages: isProduction,
    }),
  );

  // Body size cap: the API takes JSON and pre-signed upload metadata, never
  // the files themselves - those go straight to S3.
  app.use(require('express').json({ limit: '2mb' }));

  const prisma = app.get(PrismaService);
  prisma.enableShutdownHooks(app);
  app.enableShutdownHooks();

  if (!isProduction) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Alora Health API')
      .setDescription('Home health agency management platform')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    SwaggerModule.setup(
      'docs',
      app,
      SwaggerModule.createDocument(app, swaggerConfig),
    );
    logger.log('API documentation available at /docs');
  }

  const port = config.get<number>('port', 4000);
  await app.listen(port);
  logger.log(`Alora API listening on port ${port} (${config.get('env')})`);
}

void bootstrap();

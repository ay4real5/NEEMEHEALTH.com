/**
 * Typed configuration, loaded once at boot.
 *
 * Secrets are read from the environment only - never from a committed file and
 * never logged. `validateConfig` runs before the app listens, so a missing
 * production secret is a failed boot rather than a runtime surprise on the
 * first patient record.
 */
export default () => ({
  env: process.env.NODE_ENV ?? 'development',
  port: parseInt(process.env.API_PORT ?? '4000', 10),
  globalPrefix: process.env.API_GLOBAL_PREFIX ?? 'api/v1',
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:3000')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),

  database: {
    url: process.env.DATABASE_URL,
    replicaUrl: process.env.DATABASE_REPLICA_URL,
  },

  redis: {
    host: process.env.REDIS_HOST ?? 'localhost',
    port: parseInt(process.env.REDIS_PORT ?? '6379', 10),
    password: process.env.REDIS_PASSWORD,
    tls: process.env.REDIS_TLS === 'true',
  },

  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET,
    accessTtl: process.env.JWT_ACCESS_TTL ?? '15m',
    refreshSecret: process.env.JWT_REFRESH_SECRET,
    refreshTtl: process.env.JWT_REFRESH_TTL ?? '7d',
  },

  security: {
    bcryptRounds: parseInt(process.env.BCRYPT_ROUNDS ?? '12', 10),
    sessionIdleTimeoutMinutes: parseInt(process.env.SESSION_IDLE_TIMEOUT_MINUTES ?? '15', 10),
    maxFailedLoginAttempts: parseInt(process.env.MAX_FAILED_LOGIN_ATTEMPTS ?? '5', 10),
    accountLockMinutes: parseInt(process.env.ACCOUNT_LOCK_MINUTES ?? '30', 10),
    fieldEncryptionKey: process.env.FIELD_ENCRYPTION_KEY,
  },

  s3: {
    region: process.env.AWS_REGION ?? 'us-east-1',
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    bucket: process.env.S3_BUCKET,
    signedUrlTtlSeconds: parseInt(process.env.S3_SIGNED_URL_TTL_SECONDS ?? '300', 10),
  },

  maps: {
    apiKey: process.env.GOOGLE_MAPS_API_KEY,
    defaultGeofenceRadiusMeters: parseInt(process.env.DEFAULT_GEOFENCE_RADIUS_METERS ?? '200', 10),
  },

  twilio: {
    accountSid: process.env.TWILIO_ACCOUNT_SID,
    authToken: process.env.TWILIO_AUTH_TOKEN,
    phoneNumber: process.env.TWILIO_PHONE_NUMBER,
    ivrWebhookUrl: process.env.TWILIO_IVR_WEBHOOK_URL,
    verifyServiceSid: process.env.TWILIO_VERIFY_SERVICE_SID,
  },

  email: {
    sendgridApiKey: process.env.SENDGRID_API_KEY,
    from: process.env.EMAIL_FROM,
    fromName: process.env.EMAIL_FROM_NAME ?? 'Alora Health',
  },

  edi: {
    clearinghouse: process.env.EDI_CLEARINGHOUSE ?? 'availity',
    submitterId: process.env.EDI_SUBMITTER_ID,
    submitterName: process.env.EDI_SUBMITTER_NAME,
    receiverId: process.env.EDI_RECEIVER_ID,
    sftpHost: process.env.EDI_SFTP_HOST,
    sftpPort: parseInt(process.env.EDI_SFTP_PORT ?? '22', 10),
    sftpUser: process.env.EDI_SFTP_USER,
    sftpPassword: process.env.EDI_SFTP_PASSWORD,
    testMode: process.env.EDI_TEST_MODE !== 'false',
  },

  evv: {
    aggregator: process.env.EVV_AGGREGATOR ?? 'sandata',
    url: process.env.EVV_AGGREGATOR_URL,
    account: process.env.EVV_AGGREGATOR_ACCOUNT,
    username: process.env.EVV_AGGREGATOR_USERNAME,
    password: process.env.EVV_AGGREGATOR_PASSWORD,
    submissionCron: process.env.EVV_SUBMISSION_CRON ?? '0 */4 * * *',
  },

  push: {
    fcmServerKey: process.env.FCM_SERVER_KEY,
    apnsKeyId: process.env.APNS_KEY_ID,
    apnsTeamId: process.env.APNS_TEAM_ID,
    apnsBundleId: process.env.APNS_BUNDLE_ID,
  },

  observability: {
    sentryDsn: process.env.SENTRY_DSN,
    logLevel: process.env.LOG_LEVEL ?? 'info',
    auditRetentionYears: parseInt(process.env.AUDIT_LOG_RETENTION_YEARS ?? '6', 10),
  },
});

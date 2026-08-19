/**
 * Boot-time configuration check.
 *
 * In production the app refuses to start without the secrets that protect PHI.
 * Starting with a missing encryption key would mean either crashing on the
 * first patient save or, far worse, a code path that quietly stores plaintext.
 */
const ALWAYS_REQUIRED = ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'];

const PRODUCTION_REQUIRED = [
  'FIELD_ENCRYPTION_KEY',
  'REDIS_HOST',
  'S3_BUCKET',
  'AWS_REGION',
  'CORS_ORIGINS',
];

export function validateConfig(env: Record<string, unknown>): Record<string, unknown> {
  const isProduction = env.NODE_ENV === 'production';
  const missing: string[] = [];

  for (const key of ALWAYS_REQUIRED) {
    if (!env[key]) missing.push(key);
  }
  if (isProduction) {
    for (const key of PRODUCTION_REQUIRED) {
      if (!env[key]) missing.push(key);
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variable(s): ${missing.join(', ')}. See .env.example.`,
    );
  }

  // A short or default-looking JWT secret is a real-world breach path, so it
  // is treated as a configuration error rather than a warning.
  if (isProduction) {
    for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
      const value = String(env[key]);
      if (value.length < 32) {
        throw new Error(`${key} must be at least 32 characters in production.`);
      }
      if (value.includes('change-me')) {
        throw new Error(`${key} still holds the placeholder value from .env.example.`);
      }
    }
    if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
      throw new Error(
        'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must differ, or a refresh token would be accepted as an access token.',
      );
    }
  }

  return env;
}

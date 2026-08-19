import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'crypto';

/**
 * Field-level encryption for the few columns that hold identifiers we must be
 * able to read back but must never store in the clear: SSNs, agency tax IDs,
 * and TOTP secrets.
 *
 * AES-256-GCM. The authentication tag means a tampered ciphertext fails to
 * decrypt rather than yielding garbage. Disk encryption is not a substitute:
 * it protects a stolen drive, not a leaked database dump or an over-broad
 * SELECT.
 *
 * Stored layout: `v1:<iv-b64>:<tag-b64>:<ciphertext-b64>`. The version prefix
 * is what makes key rotation possible later without a flag day.
 */

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // 96-bit nonce, the GCM-recommended size
const KEY_LENGTH = 32;
const VERSION = 'v1';

export class EncryptionKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EncryptionKeyError';
  }
}

export function parseKey(base64Key: string): Buffer {
  if (!base64Key) {
    throw new EncryptionKeyError('FIELD_ENCRYPTION_KEY is not set.');
  }
  const key = Buffer.from(base64Key, 'base64');
  if (key.length !== KEY_LENGTH) {
    throw new EncryptionKeyError(
      `FIELD_ENCRYPTION_KEY must decode to ${KEY_LENGTH} bytes, got ${key.length}. Generate one with: openssl rand -base64 32`,
    );
  }
  return key;
}

export function encryptField(plaintext: string, base64Key: string): string {
  const key = parseKey(base64Key);
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64'), tag.toString('base64'), ciphertext.toString('base64')].join(':');
}

export function decryptField(payload: string, base64Key: string): string {
  const key = parseKey(base64Key);
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error('Malformed encrypted field payload.');
  }
  const [, ivB64, tagB64, ciphertextB64] = parts;
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextB64, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

export function isEncryptedField(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(`${VERSION}:`) && value.split(':').length === 4;
}

/**
 * Deterministic blind index so an encrypted column can still be searched by
 * exact match. Keyed with HMAC-style salting; never store the raw hash of a
 * low-entropy value like an SSN, which is trivially rainbow-tabled.
 */
export function blindIndex(value: string, base64Key: string): string {
  const key = parseKey(base64Key);
  return createHash('sha256')
    .update(key)
    .update(value.trim().toLowerCase())
    .digest('hex');
}

export function sha256(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}

/** Constant-time comparison - use for tokens, never `===`. */
export function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function generateSecureToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** Numeric code for SMS verification and telephony EVV confirmation. */
export function generateNumericCode(digits = 6): string {
  const max = 10 ** digits;
  const value = randomBytes(4).readUInt32BE(0) % max;
  return String(value).padStart(digits, '0');
}

/**
 * Redact known-sensitive keys from an object before it reaches a log or an
 * audit `details` column. Walks nested objects and arrays.
 */
export function redactSensitive<T>(input: T, redactedKeys: readonly string[]): T {
  const keySet = new Set(redactedKeys.map((k) => k.toLowerCase()));

  const walk = (value: unknown, depth: number): unknown => {
    if (depth > 8 || value === null || value === undefined) return value;
    if (Array.isArray(value)) return value.map((v) => walk(v, depth + 1));
    if (typeof value !== 'object') return value;

    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = keySet.has(key.toLowerCase()) ? '[REDACTED]' : walk(val, depth + 1);
    }
    return out;
  };

  return walk(input, 0) as T;
}

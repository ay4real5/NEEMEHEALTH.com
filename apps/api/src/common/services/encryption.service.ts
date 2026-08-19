import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  blindIndex,
  decryptField,
  encryptField,
  generateNumericCode,
  generateSecureToken,
  isEncryptedField,
  parseKey,
  sha256,
} from '@alora/shared';

/**
 * Field-level encryption for the columns holding identifiers we must read back
 * but must never store in the clear: patient and staff SSNs, the agency tax ID,
 * and TOTP secrets.
 *
 * The key is validated at boot rather than on first use - discovering a
 * malformed key when a nurse saves an admission is far worse than refusing to
 * start.
 */
@Injectable()
export class EncryptionService implements OnModuleInit {
  private readonly logger = new Logger(EncryptionService.name);
  private readonly key: string;

  constructor(private readonly config: ConfigService) {
    this.key = this.config.get<string>('FIELD_ENCRYPTION_KEY', '');
  }

  onModuleInit(): void {
    if (!this.key) {
      // Non-production keeps developer onboarding cheap, but every write that
      // needs the key will still fail loudly rather than store plaintext.
      const message =
        'FIELD_ENCRYPTION_KEY is not set. Encrypted fields cannot be read or written.';
      if (this.config.get('NODE_ENV') === 'production') {
        throw new Error(message);
      }
      this.logger.warn(message);
      return;
    }
    parseKey(this.key); // throws on a wrong-length key
    this.logger.log('Field encryption key loaded');
  }

  encrypt(plaintext: string | null | undefined): string | null {
    if (plaintext === null || plaintext === undefined || plaintext === '') return null;
    return encryptField(plaintext, this.key);
  }

  decrypt(ciphertext: string | null | undefined): string | null {
    if (!ciphertext) return null;
    if (!isEncryptedField(ciphertext)) {
      // A value that predates encryption, or was written by hand. Do not
      // silently return it as though it were decrypted.
      this.logger.error('Encountered a non-encrypted value in an encrypted column.');
      return null;
    }
    try {
      return decryptField(ciphertext, this.key);
    } catch {
      // Wrong key or tampered ciphertext. Never fall back to the raw bytes.
      this.logger.error('Failed to decrypt an encrypted field.');
      return null;
    }
  }

  /** Deterministic index so an encrypted column can still be exact-matched. */
  index(value: string): string {
    return blindIndex(value, this.key);
  }

  hash(value: string): string {
    return sha256(value);
  }

  token(bytes = 32): string {
    return generateSecureToken(bytes);
  }

  numericCode(digits = 6): string {
    return generateNumericCode(digits);
  }
}

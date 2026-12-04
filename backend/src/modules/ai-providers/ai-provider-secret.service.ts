import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

import { EncryptionService } from '../../common/crypto/encryption.service';

const DEV_PREFIX = 'dev-v1';
const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;

/**
 * Encrypts AI provider API keys at rest using the project's AES-256-GCM EncryptionService.
 * - Production: strictly requires CREDENTIALS_ENCRYPTION_KEY or BACKUP_ENCRYPTION_KEY (32-byte base64).
 * - Non-production (dev/test): falls back to an AES-256-GCM key derived via scrypt from JWT_SECRET
 *   so secrets are still encrypted at rest and never stored in plaintext.
 */
@Injectable()
export class AiProviderSecretService {
  constructor(
    private readonly encryption: EncryptionService,
    private readonly config: ConfigService,
  ) {}

  encrypt(plaintext: string): string {
    if (this.hasExplicitEncryptionKey()) {
      return this.encryption.encrypt(plaintext);
    }
    if (this.isProduction()) {
      throw new ServiceUnavailableException(
        'Encryption key is not configured. Set CREDENTIALS_ENCRYPTION_KEY or BACKUP_ENCRYPTION_KEY (32-byte base64) to store AI API keys securely.',
      );
    }
    const key = this.deriveDevKey();
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return [
      DEV_PREFIX,
      iv.toString('base64url'),
      authTag.toString('base64url'),
      encrypted.toString('base64url'),
    ].join(':');
  }

  decrypt(ciphertext: string): string {
    if (ciphertext.startsWith('v1:')) {
      return this.encryption.decrypt(ciphertext);
    }
    if (ciphertext.startsWith(`${DEV_PREFIX}:`)) {
      const parts = ciphertext.split(':');
      if (parts.length !== 4) {
        throw new Error('Unsupported AI secret ciphertext format.');
      }
      const [, ivB64, tagB64, dataB64] = parts;
      const key = this.deriveDevKey();
      const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivB64, 'base64url'));
      decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
      return Buffer.concat([
        decipher.update(Buffer.from(dataB64, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
    }
    throw new Error('Unsupported AI secret ciphertext format.');
  }

  private hasExplicitEncryptionKey(): boolean {
    const raw =
      this.config.get<string>('CREDENTIALS_ENCRYPTION_KEY')?.trim() ||
      this.config.get<string>('BACKUP_ENCRYPTION_KEY')?.trim();
    return Boolean(raw);
  }

  private isProduction(): boolean {
    return this.config.get<string>('NODE_ENV') === 'production';
  }

  private deriveDevKey(): Buffer {
    const jwtSecret = this.config.get<string>('JWT_SECRET')?.trim();
    if (!jwtSecret) {
      throw new ServiceUnavailableException('JWT_SECRET is required to derive local encryption key.');
    }
    return scryptSync(jwtSecret, 'emdad-ai-provider-secret-v1', 32);
  }
}

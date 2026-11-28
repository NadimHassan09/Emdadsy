import {
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHmac, randomUUID, timingSafeEqual } from 'crypto';

import { BackupConfig } from './backup-config';

type TokenPayload = {
  jobId: string;
  userId: string;
  exp: number;
  /** Unique token id — enables single-use enforcement. */
  jti: string;
};

@Injectable()
export class BackupDownloadTokenService {
  /** jti -> exp (unix s). In-memory per process; entries pruned after expiry. */
  private readonly usedJti = new Map<string, number>();

  constructor(private readonly backupConfig: BackupConfig) {}

  issue(jobId: string, userId: string): { token: string; expiresAt: string; expiresInSec: number } {
    const ttl = this.backupConfig.downloadTokenTtlSec;
    const exp = Math.floor(Date.now() / 1000) + ttl;
    const token = this.sign({ jobId, userId, exp, jti: randomUUID() });
    return {
      token,
      expiresAt: new Date(exp * 1000).toISOString(),
      expiresInSec: ttl,
    };
  }

  verify(token: string, jobId: string, userId: string): void {
    const payload = this.assertValid(token, jobId);
    if (payload.userId !== userId) {
      throw new UnauthorizedException('Invalid download token.');
    }
  }

  /**
   * Validate a download token for a backup job without requiring a JWT session.
   * Used by the browser-native download navigation (avoids XHR/blob truncation).
   */
  assertValid(token: string, jobId: string): { userId: string; exp: number } {
    if (!token?.trim()) {
      throw new UnauthorizedException('Download token is required.');
    }
    const payload = this.parseAndVerify(token);
    if (payload.jobId !== jobId) {
      throw new UnauthorizedException('Invalid download token.');
    }
    if (payload.exp < Math.floor(Date.now() / 1000)) {
      throw new UnauthorizedException('Download token has expired.');
    }
    return { userId: payload.userId, exp: payload.exp };
  }

  /**
   * Mark a (validated) token as used. Throws if it was already consumed, making
   * each download token single-use. Call synchronously right after validation;
   * call `release` if the download then fails before any bytes were sent.
   */
  consume(token: string): void {
    const { jti, exp } = this.parseAndVerify(token);
    const now = Math.floor(Date.now() / 1000);
    for (const [k, e] of this.usedJti) if (e < now) this.usedJti.delete(k);
    if (!jti || this.usedJti.has(jti)) {
      throw new UnauthorizedException('Download token has already been used.');
    }
    this.usedJti.set(jti, exp);
  }

  /** Release a consumed token (used when the download failed before any bytes were sent). */
  release(token: string): void {
    try {
      this.usedJti.delete(this.parseAndVerify(token).jti);
    } catch {
      /* ignore */
    }
  }

  buildDownloadUrl(jobId: string, token: string, apiBasePath = '/api'): string {
    const q = new URLSearchParams({ token });
    return `${apiBasePath}/backups/${jobId}/download?${q.toString()}`;
  }

  private secret(): string {
    try {
      return this.backupConfig.signingSecret;
    } catch {
      throw new ServiceUnavailableException('Backup download tokens are not configured.');
    }
  }

  private sign(payload: TokenPayload): string {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = createHmac('sha256', this.secret())
      .update(body)
      .digest('base64url');
    return `${body}.${sig}`;
  }

  private parseAndVerify(token: string): TokenPayload {
    const parts = token.split('.');
    if (parts.length !== 2) {
      throw new UnauthorizedException('Invalid download token.');
    }
    const [body, sig] = parts;
    const expected = createHmac('sha256', this.secret())
      .update(body)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new UnauthorizedException('Invalid download token.');
    }
    try {
      return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    } catch {
      throw new UnauthorizedException('Invalid download token.');
    }
  }
}

import { UnauthorizedException } from '@nestjs/common';

import { BackupConfig } from './backup-config';
import { BackupDownloadTokenService } from './backup-download-token.service';

const cfg = (env: Record<string, any>) => new BackupConfig({ get: (k: string) => env[k] } as any);

describe('BackupDownloadTokenService', () => {
  const svc = new BackupDownloadTokenService(cfg({ BACKUP_SIGNING_SECRET: 'x'.repeat(32) }));
  it('token is single-use', () => {
    const { token } = svc.issue('job1', 'u1');
    expect(svc.assertValid(token, 'job1').userId).toBe('u1');
    svc.consume(token);
    expect(() => svc.consume(token)).toThrow(UnauthorizedException);
  });
  it('release allows retry after a failed download', () => {
    const { token } = svc.issue('job1', 'u1');
    svc.consume(token);
    svc.release(token);
    expect(() => svc.consume(token)).not.toThrow();
  });
  it('fails closed without a configured secret', () => {
    const s = new BackupDownloadTokenService(cfg({}));
    expect(() => s.issue('j', 'u')).toThrow();
  });
});

import { redactAuditState, redactSecretsForStorage } from './audit-log-redaction.util';

describe('audit redaction', () => {
  const input = { clientSecret: 's1', webhookSecret: 'w', apiSecret: 'a', password: 'p', refresh_token: 'r', privateKey: 'k', name: 'ok', n: { passwordHash: 'h', list: [{ clientSecret: 'z' }] } };
  it('redacts credentials on read', () => {
    const out: any = redactAuditState(input);
    expect(out.clientSecret).toBe('[REDACTED]');
    expect(out.n.list[0].clientSecret).toBe('[REDACTED]');
    expect(out.name).toBe('ok');
    expect(JSON.stringify(out)).not.toMatch(/"(s1|w|a|p|r|k|h|z)"/);
  });
  it('redacts credentials on write without truncating', () => {
    const out: any = redactSecretsForStorage({ ...input, big: 'x'.repeat(5000) });
    expect(out.clientSecret).toBe('[REDACTED]');
    expect(out.big.length).toBe(5000);
  });
});

import { BadRequestException } from '@nestjs/common';

import { assertSafeOutboundUrl, checkOutboundUrlShape, isBlockedAddress } from './ssrf-guard';

describe('ssrf-guard', () => {
  it.each([
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.1.1', '169.254.169.254', '0.0.0.0',
    '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe',
  ])('blocks %s', (a) => expect(isBlockedAddress(a)).toBe(true));

  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111'])('allows %s', (a) =>
    expect(isBlockedAddress(a)).toBe(false),
  );

  it.each([
    'http://example.com/x', 'https://localhost/x', 'https://127.0.0.1/', 'https://[::1]/',
    'https://169.254.169.254/latest/meta-data', 'https://10.0.0.5/', 'https://user:pw@example.com/', 'ftp://example.com', 'nope',
    'https://foo.internal/', 'https://a.localhost/',
  ])('shape rejects %s', (u) => expect(checkOutboundUrlShape(u).ok).toBe(false));

  it('shape allows public https', () => expect(checkOutboundUrlShape('https://api.example.com/rate').ok).toBe(true));

  it('rejects hostnames resolving to private IPs', async () => {
    await expect(
      assertSafeOutboundUrl('https://evil.example.com/', { resolver: async () => [{ address: '10.0.0.1' }] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      assertSafeOutboundUrl('https://evil.example.com/', {
        resolver: async () => [{ address: '8.8.8.8' }, { address: '169.254.169.254' }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts hostnames resolving to public IPs', async () => {
    const u = await assertSafeOutboundUrl('https://ok.example.com/r', { resolver: async () => [{ address: '8.8.8.8' }] });
    expect(u.hostname).toBe('ok.example.com');
  });

  it('unresolvable host is a 400', async () => {
    await expect(
      assertSafeOutboundUrl('https://nx.example.com/', { resolver: async () => { throw new Error('ENOTFOUND'); } }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

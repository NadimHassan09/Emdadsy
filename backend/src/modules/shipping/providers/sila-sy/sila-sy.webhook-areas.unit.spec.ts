import { SilaSyAdapter } from './sila-sy.adapter';
import { SilaSyHttpClient } from './sila-sy.http-client';

describe('SilaSyAdapter.registerWebhook idempotency', () => {
  const credentials = { username: 'sila_live_testkey123', password: '' };
  const url = 'https://example.test/api/shipping/webhooks/sila';

  it('a second registration leaves exactly one active endpoint', async () => {
    const hooks: Array<{ id: string; url: string; active: boolean }> = [];
    let n = 0;
    const http = {
      get: jest.fn(async (path: string) => {
        if (path === 'webhooks') return hooks.map((h) => ({ ...h }));
        return [];
      }),
      post: jest.fn(async (_p: string, _k: string, body: { url: string }) => {
        const h = { id: `wh_${++n}`, url: body.url, active: true };
        hooks.push(h);
        return { id: h.id, secret: `whsec_${n}` };
      }),
      delete: jest.fn(async (path: string) => {
        const id = path.replace('webhooks/', '');
        const h = hooks.find((x) => x.id === id);
        if (h) h.active = false;
        return { id, active: false };
      }),
    } as unknown as jest.Mocked<SilaSyHttpClient>;
    const adapter = new SilaSyAdapter(http);

    const first = await adapter.registerWebhook(credentials, url, '');
    const second = await adapter.registerWebhook(credentials, url, '');

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(second.webhookId).toBe('wh_2');
    expect(hooks.filter((h) => h.active)).toHaveLength(1);
    expect(hooks.filter((h) => h.active)[0].id).toBe('wh_2');
  });

  it('does not touch endpoints registered for other URLs', async () => {
    const http = {
      get: jest.fn(async () => [{ id: 'other', url: 'https://other.test/x', active: true }]),
      post: jest.fn(async () => ({ id: 'wh_1', secret: 's' })),
      delete: jest.fn(),
    } as unknown as jest.Mocked<SilaSyHttpClient>;
    const adapter = new SilaSyAdapter(http);
    await adapter.registerWebhook(credentials, url, '');
    expect(http.delete).not.toHaveBeenCalled();
  });
});

describe('SilaSyAdapter.listChildAreas paging', () => {
  const credentials = { username: 'sila_live_testkey123', password: '' };

  it('reads all pages', async () => {
    const getEnvelope = jest.fn(async (path: string) => {
      const page = Number(/page=(\d+)/.exec(path)?.[1] ?? 1);
      const rows = [{ id: `a${page}1` }, { id: `a${page}2` }];
      return { data: rows, meta: { has_more: page < 3, page } };
    });
    const adapter = new SilaSyAdapter({ getEnvelope } as unknown as SilaSyHttpClient);
    const rows = await (adapter as any).listChildAreas(credentials, 'prov1');
    expect(rows.map((r: { id: string }) => r.id)).toEqual(['a11', 'a12', 'a21', 'a22', 'a31', 'a32']);
    expect(getEnvelope).toHaveBeenCalledTimes(3);
  });

  it('stops at the page cap when the provider keeps saying has_more', async () => {
    let page = 0;
    const getEnvelope = jest.fn(async () => {
      page += 1;
      return { data: [{ id: `p${page}` }], meta: { has_more: true } };
    });
    const adapter = new SilaSyAdapter({ getEnvelope } as unknown as SilaSyHttpClient);
    await (adapter as any).listChildAreas(credentials, 'prov1');
    expect(getEnvelope.mock.calls.length).toBeLessThanOrEqual(25);
  });
});

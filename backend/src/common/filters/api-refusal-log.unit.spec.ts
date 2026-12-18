/**
 * D-147: every refused client API call leaves one `api_refusal` log line with the company, the
 * API key id, the endpoint, the code, the fields and rules, and the client's order reference,
 * and never the recipient's name, phone, address or any secret.
 */
import { apiRefusalLogRecord } from './api-refusal-log';

const req = {
  method: 'POST',
  originalUrl: '/api/v1/oms/orders?debug=1',
  headers: { 'x-api-key': 'emd_live_key', 'x-api-secret': 'top-secret' },
  user: { id: 'u-1', companyId: 'co-1' },
  apiCredential: { id: 'cred-1', companyId: 'co-1', scope: 'oms' },
  body: {
    externalOrderId: 'SHOP-77',
    recipientName: 'Secret Person',
    recipientPhone: '0944999888',
    address: { governorate: 'حلب', city: 'أتارب', neighborhood: 'Hidden Street' },
  },
};

const body = {
  success: false as const,
  error: {
    code: 'VALIDATION_ERROR',
    message: 'Order payload is invalid. 2 problems: recipientPhone: …; address.neighborhood: …',
    fields: {
      recipientPhone: 'recipientPhone is not a valid Syrian mobile number: it has 8 digits after 963.',
      neighborhood: 'Unknown neighborhood "Hidden Street" for أتارب, حلب.',
    },
  },
};

describe('D-147 apiRefusalLogRecord', () => {
  it('names company, key, endpoint, code, fields and the client order reference', () => {
    const rec = apiRefusalLogRecord(req, 400, body, 'req-1')!;
    expect(rec).toMatchObject({
      msg: 'api_refusal',
      requestId: 'req-1',
      method: 'POST',
      endpoint: '/api/v1/oms/orders',
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      companyId: 'co-1',
      apiCredentialId: 'cred-1',
      externalOrderId: 'SHOP-77',
    });
    expect(Object.keys(rec.fields!)).toEqual(['recipientPhone', 'neighborhood']);
    expect(rec.fields!.recipientPhone).toContain('8 digits');
  });

  it('never carries personal data or secrets', () => {
    const text = JSON.stringify(apiRefusalLogRecord(req, 400, body, 'req-1'));
    for (const secret of ['Secret Person', '0944999888', 'Hidden Street', 'top-secret', 'emd_live_key', 'debug=1']) {
      expect(text).not.toContain(secret);
    }
  });

  it('logs auth refusals on API routes too (no credential yet)', () => {
    const rec = apiRefusalLogRecord(
      { ...req, user: undefined, apiCredential: undefined },
      401,
      { success: false, error: { code: 'UNAUTHORIZED', message: 'Invalid API credentials.' } },
      'req-2',
    )!;
    expect(rec.companyId).toBeNull();
    expect(rec.apiCredentialId).toBeNull();
    expect(rec.code).toBe('UNAUTHORIZED');
  });

  it('a strange externalOrderId is not copied into the log', () => {
    const rec = apiRefusalLogRecord(
      { ...req, body: { externalOrderId: 'call me 0944999888 please' } },
      400,
      body,
      'r',
    )!;
    expect(rec.externalOrderId).toBeNull();
  });

  it('ignores non-API paths and successes', () => {
    expect(apiRefusalLogRecord({ ...req, originalUrl: '/api/client/oms/orders' }, 400, body, 'r')).toBeNull();
    expect(apiRefusalLogRecord(req, 500, body, 'r')).toBeNull();
  });
});

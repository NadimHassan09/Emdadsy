import type { ArgumentsHost } from '@nestjs/common';

import { AllExceptionsFilter } from './all-exceptions.filter';

function run(err: unknown) {
  const out: { status?: number; body?: any } = {};
  const res = {
    status(s: number) { out.status = s; return this; },
    json(b: unknown) { out.body = b; return this; },
  };
  const host = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ method: 'POST', url: '/x', headers: {} }) }) };
  new AllExceptionsFilter().catch(err, host as unknown as ArgumentsHost);
  return out;
}

describe('AllExceptionsFilter body-parser errors', () => {
  it('maps entity.too.large to 413 envelope', () => {
    const e = Object.assign(new Error('request entity too large'), { status: 413, statusCode: 413, type: 'entity.too.large' });
    const r = run(e);
    expect(r.status).toBe(413);
    expect(r.body).toMatchObject({ success: false, error: { code: 'PAYLOAD_TOO_LARGE' } });
  });

  it('maps malformed JSON (SyntaxError status 400) to 400', () => {
    const e = Object.assign(new SyntaxError('Unexpected token'), { status: 400, statusCode: 400, type: 'entity.parse.failed' });
    const r = run(e);
    expect(r.status).toBe(400);
    expect(r.body.success).toBe(false);
  });

  it('keeps unknown errors as 500', () => {
    expect(run(new Error('boom')).status).toBe(500);
  });
});

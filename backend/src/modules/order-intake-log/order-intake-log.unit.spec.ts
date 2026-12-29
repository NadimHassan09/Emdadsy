import { EventEmitter } from 'events';

import { markIntakeProcessed, orderIntakeLogMiddleware } from './order-intake-log.middleware';
import {
  capText,
  clientIpFrom,
  intakeChanges,
  intakeChannelFor,
  intakeCurrency,
  intakeOrderFacts,
  intakeOutcome,
  jsonSafe,
  keptHeaders,
} from './order-intake-record';

describe('D-149 order intake log helpers', () => {
  it('IL1 picks the five order-creating routes and nothing else', () => {
    expect(intakeChannelFor('POST', '/api/v1/oms/orders')).toBe('api');
    expect(intakeChannelFor('POST', '/api/client/oms/orders')).toBe('client_form');
    expect(intakeChannelFor('POST', '/api/client/oms/orders/import')).toBe('client_import');
    expect(intakeChannelFor('POST', '/api/oms/orders?x=1')).toBe('admin_form');
    expect(intakeChannelFor('POST', '/api/oms/orders/import')).toBe('admin_import');
    expect(intakeChannelFor('GET', '/api/v1/oms/orders')).toBeNull();
    expect(intakeChannelFor('POST', '/api/oms/orders/import/preview')).toBeNull();
    expect(intakeChannelFor('POST', '/api/oms/orders/confirm-bulk')).toBeNull();
  });

  it('IL2 never keeps secret headers', () => {
    const h = keptHeaders({
      authorization: 'Bearer x',
      cookie: 'a=b',
      'x-api-key': 'k',
      'x-api-secret': 's',
      'content-type': 'application/json',
      'user-agent': 'GuzzleHttp/7',
    });
    expect(h).toEqual({ 'content-type': 'application/json', 'user-agent': 'GuzzleHttp/7' });
  });

  it('IL3 takes the client IP from X-Forwarded-For, the proxy from the socket', () => {
    expect(clientIpFrom({ 'x-forwarded-for': '5.6.7.8, 172.16.2.1' }, '::ffff:172.16.2.4')).toEqual({
      clientIp: '5.6.7.8',
      forwardedFor: '5.6.7.8, 172.16.2.1',
      proxyIp: '172.16.2.4',
    });
    // The sender wrote 1.1.1.1 itself; 5.6.7.8 is what our Nginx saw.
    expect(clientIpFrom({ 'x-forwarded-for': '1.1.1.1, 5.6.7.8, 172.16.2.1' }, '172.16.2.4').clientIp).toBe('5.6.7.8');
    expect(clientIpFrom({}, '::ffff:10.0.0.9').clientIp).toBe('10.0.0.9');
  });

  it('IL4 lists what changed between what was sent and what was processed', () => {
    const changes = intakeChanges(
      { recipientPhone: '0994926379 ', codAmount: '15', extra: 1, lines: [{ sku: 'A', quantity: '2' }] },
      { recipientPhone: '0994926379', codAmount: 15, lines: [{ sku: 'A', quantity: 2 }] },
    );
    expect(changes).toEqual([
      { path: 'recipientPhone', received: '0994926379 ', processed: '0994926379', kind: 'changed' },
      { path: 'codAmount', received: '15', processed: 15, kind: 'changed' },
      { path: 'extra', received: 1, processed: null, kind: 'removed' },
      { path: 'lines[0].quantity', received: '2', processed: 2, kind: 'changed' },
    ]);
    expect(intakeChanges({ a: 1 }, { a: 1 })).toEqual([]);
  });

  it('IL5 outcome from the answer, imports judged by their counts', () => {
    expect(intakeOutcome(201, true, { data: { id: 'x' } })).toBe('created');
    expect(intakeOutcome(201, true, { data: { idempotentReplay: true } })).toBe('duplicate');
    expect(intakeOutcome(400, true, null)).toBe('refused');
    expect(intakeOutcome(500, true, null)).toBe('failed');
    expect(intakeOutcome(null, false, null)).toBe('aborted');
    expect(intakeOutcome(200, true, { data: { created: 0, invalid: 3, duplicate: 0 } })).toBe('refused');
    expect(intakeOutcome(200, true, { data: { created: 2, invalid: 1 } })).toBe('created');
    expect(intakeOutcome(200, true, { data: { created: 0, invalid: 0, duplicate: 4 } })).toBe('duplicate');
  });
});

function fakeExchange(opts: { method?: string; url: string; headers?: Record<string, string>; rawBody?: string }) {
  const req = Object.assign(new EventEmitter(), {
    method: opts.method ?? 'POST',
    url: opts.url,
    originalUrl: opts.url,
    headers: opts.headers ?? {},
    httpVersion: '1.1',
    socket: { remoteAddress: '::ffff:172.16.2.4' },
    ip: '::ffff:172.16.2.4',
    body: opts.rawBody ? JSON.parse(opts.rawBody) : undefined,
    rawBody: opts.rawBody ? Buffer.from(opts.rawBody) : undefined,
    get(name: string) {
      return (opts.headers ?? {})[name.toLowerCase()];
    },
  });
  const res = Object.assign(new EventEmitter(), {
    locals: { requestId: 'req-1' } as Record<string, unknown>,
    statusCode: 200,
    writableFinished: false,
    send(_body: unknown) {
      return res;
    },
  });
  return { req, res };
}

describe('D-149 order intake log middleware', () => {
  const flush = () => new Promise((r) => setImmediate(r));

  it('IL6 records a refused API order with the raw body, the processed input and the IP', async () => {
    const create = jest.fn().mockResolvedValue({});
    const raw = '{"externalOrderId":"4865976364","recipientName":"Nadim Hassan","recipientPhone":"09949263790","codAmount":"15"}';
    const { req, res } = fakeExchange({
      url: '/api/v1/oms/orders',
      rawBody: raw,
      headers: {
        'content-type': 'application/json',
        'content-length': String(Buffer.byteLength(raw)),
        'x-forwarded-for': '5.6.7.8, 172.16.2.1',
        'user-agent': 'GuzzleHttp/7',
        'x-api-secret': 'never',
      },
    });
    const next = jest.fn();
    orderIntakeLogMiddleware({ orderIntakeLog: { create } })(req as never, res as never, next);
    expect(next).toHaveBeenCalled();
    markIntakeProcessed(res as never, { ...JSON.parse(raw), codAmount: 15 });
    res.statusCode = 400;
    (res as unknown as { send: (b: unknown) => void }).send(
      JSON.stringify({ success: false, error: { code: 'VALIDATION_ERROR', message: 'bad phone', fields: { recipientPhone: 'bad phone' } } }),
    );
    res.writableFinished = true;
    res.emit('close');
    await flush();

    expect(create).toHaveBeenCalledTimes(1);
    const data = create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      channel: 'api',
      outcome: 'refused',
      statusCode: 400,
      requestId: 'req-1',
      clientIp: '5.6.7.8',
      proxyIp: '172.16.2.4',
      userAgent: 'GuzzleHttp/7',
      rawBody: raw,
      recipientPhone: '09949263790',
      recipientName: 'Nadim Hassan',
      externalOrderId: '4865976364',
      errorCode: 'VALIDATION_ERROR',
      errorFields: { recipientPhone: 'bad phone' },
    });
    expect(data.processedBody).toMatchObject({ codAmount: 15 });
    expect(Number(data.contentLengthHeader)).toBe(Buffer.byteLength(raw));
    expect(Number(data.bytesReceived)).toBe(Buffer.byteLength(raw));
    expect(data.requestHeaders['x-api-secret']).toBeUndefined();
    expect(data.transport).toMatchObject({ clientClosedBeforeResponse: false, lengthMismatch: null });
  });

  it('IL7 records a body cut short (body-parser error) and a client that hung up', async () => {
    const create = jest.fn().mockResolvedValue({});
    const { req, res } = fakeExchange({ url: '/api/v1/oms/orders', headers: { 'content-length': '500' } });
    orderIntakeLogMiddleware({ orderIntakeLog: { create } })(req as never, res as never, jest.fn());
    res.locals.bodyParserError = { type: 'request.size.invalid', message: 'request size did not match content length', expected: 500, received: 312 };
    req.emit('aborted');
    res.emit('close');
    await flush();
    const data = create.mock.calls[0][0].data;
    expect(data.outcome).toBe('aborted');
    expect(data.transport).toMatchObject({
      aborted: true,
      clientClosedBeforeResponse: true,
      lengthMismatch: { expected: 500, received: 312 },
      bodyParserError: { type: 'request.size.invalid' },
    });
  });

  it('IL9 keeps only a little of a request without a valid login, and no flood of 429s', async () => {
    const create = jest.fn().mockResolvedValue({});
    const raw = JSON.stringify({ recipientName: 'x'.repeat(50_000) });
    const run = async (statusCode: number) => {
      const { req, res } = fakeExchange({ url: '/api/v1/oms/orders', rawBody: raw });
      orderIntakeLogMiddleware({ orderIntakeLog: { create } })(req as never, res as never, jest.fn());
      res.statusCode = statusCode;
      res.writableFinished = true;
      res.emit('close');
      await flush();
    };
    await run(429);
    expect(create).not.toHaveBeenCalled();
    await run(401);
    const data = create.mock.calls[0][0].data;
    expect(data.rawBody).toHaveLength(16 * 1024);
    expect(data.rawBodyTruncated).toBe(true);
    expect(data.parsedBody).toBeUndefined();
  });

  it('IL10 odd characters never lose the entry; an import says why rows were refused', () => {
    expect(jsonSafe({ 'a\u0000': 'b\u0000c\ud800' })).toEqual({ 'a\uFFFD': 'b\uFFFDc\uFFFD' });
    expect(capText('x\u0000😀', 10).text).toBe('x\uFFFD😀');
    const facts = intakeOrderFacts(null, {
      data: { created: 1, invalid: 1, duplicate: 0, createdOrderNumbers: ['OMS-1'], errors: [{ rowNumber: 4, error: 'bad phone' }] },
    });
    expect(intakeOrderFacts({ paymentMethod: 'COD', lines: [{ unitPrice: 8, quantity: 2 }] }, null).codAmount).toBe('16');
    expect(intakeOrderFacts({ paymentMethod: 'Prepaid', lines: [{ unitPrice: 8, quantity: 2 }] }, null).codAmount).toBeNull();
    expect(facts.orderNumber).toBe('OMS-1');
    expect(facts.errorMessage).toBe('1 created, 1 refused, 0 duplicate, 0 incomplete. Row 4: bad phone');
  });

  it('IL8 ignores other routes and never breaks the request when the write fails', async () => {
    const create = jest.fn().mockRejectedValue(new Error('db down'));
    const warn = jest.fn();
    const mw = orderIntakeLogMiddleware({ orderIntakeLog: { create } }, { warn } as never);
    const other = fakeExchange({ method: 'GET', url: '/api/oms/orders' });
    mw(other.req as never, other.res as never, jest.fn());
    other.res.emit('close');
    const api = fakeExchange({ url: '/api/v1/oms/orders', rawBody: '{}' });
    mw(api.req as never, api.res as never, jest.fn());
    api.res.writableFinished = true;
    api.res.emit('close');
    await flush();
    await flush();
    expect(create).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('db down'));
  });
});

describe('D-167 the log says in which currency the order arrived', () => {
  it.each([
    ['api', { currency: 'SYP' }, 'SYP'],
    ['api', { currency: 'SYP_NEW' }, 'SYP'],
    ['api', { currency: 'EUR' }, 'EUR'],
    ['api', { currency: 5 }, '5'],
    ['api', { currency: 'x'.repeat(100) }, 'x'.repeat(16)],
    ['api', { recipientName: 'A' }, 'none'],
    ['admin_form', { currency: ' usd ' }, 'USD'],
    ['client_import', { currency: 'USD' }, null],
    ['api', null, null],
  ])('%s %j -> %j', (channel, body, shown) => {
    expect(intakeCurrency(channel, body)).toBe(shown);
  });
});

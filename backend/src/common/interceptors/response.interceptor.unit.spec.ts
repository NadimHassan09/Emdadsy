import { StreamableFile } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { Readable } from 'stream';

import { ResponseInterceptor } from './response.interceptor';

const run = (data: unknown) =>
  lastValueFrom(new ResponseInterceptor().intercept({} as never, { handle: () => of(data) } as never));

describe('ResponseInterceptor', () => {
  it('wraps plain data in the success envelope', async () => {
    expect(await run({ a: 1 })).toEqual({ success: true, data: { a: 1 } });
  });

  it('passes files through untouched (an enveloped .xlsx could not be opened by Excel)', async () => {
    const file = new StreamableFile(Buffer.from('PK\u0003\u0004'));
    expect(await run(file)).toBe(file);
    const stream = Readable.from(['x']);
    expect(await run(stream)).toBe(stream);
    const buf = Buffer.from('a,b');
    expect(await run(buf)).toBe(buf);
    expect(await run('a,b')).toBe('a,b');
  });

  it('leaves an already wrapped answer alone', async () => {
    const body = { success: false, error: 'x' };
    expect(await run(body)).toBe(body);
  });
});

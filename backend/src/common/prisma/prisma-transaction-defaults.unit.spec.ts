const mockConstructorArgs: unknown[] = [];

jest.mock('@prisma/client', () => ({
  PrismaClient: class {
    constructor(options: unknown) {
      mockConstructorArgs.push(options);
    }
  },
}));

import { PrismaService, TRANSACTION_DEFAULTS } from './prisma.service';

describe('Prisma transaction defaults', () => {
  it('FIN-0042 transactions get at least 15 s to run and 5 s to get a connection', () => {
    expect(TRANSACTION_DEFAULTS.timeout).toBeGreaterThanOrEqual(15_000);
    expect(TRANSACTION_DEFAULTS.maxWait).toBeGreaterThanOrEqual(5_000);
  });

  it('FIN-0042 the Prisma client is built with those defaults', () => {
    new PrismaService();
    expect(mockConstructorArgs.at(-1)).toMatchObject({ transactionOptions: TRANSACTION_DEFAULTS });
  });
});

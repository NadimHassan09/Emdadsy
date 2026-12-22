/** P-007 (client 2026-12-22): who may save a client's PDF choice, what is stored, and that the client's own PDF follows it. */
import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { FINANCE_LEVEL_KEY } from '../../common/auth/finance-level.guard';
import { ClientSettlementsController } from './client-settlements.controller';
import { SettlementsController } from './settlements.controller';
import { SettlementsService } from './settlements.service';

const SAVED = { sort: 'city', dir: 'desc', group: 'city' };
const NEXT = { sort: 'date', dir: 'desc', group: 'day' } as const;
const before = process.env.FINANCE_SETTLEMENTS_ENABLED;
beforeAll(() => {
  process.env.FINANCE_SETTLEMENTS_ENABLED = 'true';
});
afterAll(() => {
  if (before === undefined) delete process.env.FINANCE_SETTLEMENTS_ENABLED;
  else process.env.FINANCE_SETTLEMENTS_ENABLED = before;
});

function setup(owns = true) {
  const row = {
    id: 's', companyId: 'c', number: 'STL-1', status: 'issued', periodFrom: null, periodTo: null, paymentReference: null,
    net: new Prisma.Decimal(0), lines: [], company: { id: 'c', name: 'Dala3', settlementPdfLayout: SAVED },
  };
  const tx = {
    settlement: { findUnique: jest.fn(async () => row), findFirst: jest.fn(async () => row) },
    company: { update: jest.fn(async () => row.company) },
    $executeRaw: jest.fn(async (..._args: unknown[]) => 1),
    $executeRawUnsafe: jest.fn(async () => 1),
    $queryRaw: jest.fn(async () => []),
  };
  const prisma = { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) };
  const access = {
    validateResourceOwnership: jest.fn(() => {
      if (!owns) throw new ForbiddenException();
    }),
  };
  const audits = () =>
    tx.$executeRaw.mock.calls.map(([q]) => (q as Prisma.Sql).values ?? []).filter((v) => v.includes('finance.settlement.pdf_layout_saved'));
  return { tx, prisma, audits, service: new SettlementsService(prisma as never, access as never) };
}
const user = (role: string) => ({ id: 'u', email: 'u@x', role, companyId: null }) as never;

describe('P-007 saving the choice for a client', () => {
  it('stores only the three choices, and records who changed what', async () => {
    const { service, tx, audits } = setup();
    const result = await service.savePdfLayout(user('finance'), 's', { ...NEXT, extra: 'x' } as never);
    expect(result).toEqual({ company: { id: 'c', name: 'Dala3' }, layout: NEXT });
    expect(tx.company.update).toHaveBeenCalledWith({ where: { id: 'c' }, data: { settlementPdfLayout: NEXT } });
    expect(audits()).toHaveLength(1);
    const states = audits()[0].filter((v) => typeof v === 'string' && v.startsWith('{')).map((v) => JSON.parse(v as string));
    expect(states).toEqual([SAVED, expect.objectContaining(NEXT)]);
  });

  it.each(['wh_operator', 'viewer', 'client_admin'])('refuses %s', async (role) => {
    const { service, tx } = setup();
    await expect(service.savePdfLayout(user(role), 's', NEXT)).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.company.update).not.toHaveBeenCalled();
  });

  it('refuses a settlement of a company the user has no access to, for reading and for saving', async () => {
    const { service, tx } = setup(false);
    await expect(service.pdfLayout(user('finance'), 's')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.savePdfLayout(user('finance'), 's', NEXT)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.clientPdfData(user('finance'), 's')).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.company.update).not.toHaveBeenCalled();
  });

  it('the routes ask for the finance level: read to see, write to save', () => {
    const level = (name: 'pdfLayout' | 'savePdfLayout') => Reflect.getMetadata(FINANCE_LEVEL_KEY, SettlementsController.prototype[name]);
    expect([level('pdfLayout'), level('savePdfLayout')]).toEqual(['read', 'write']);
  });
});

describe('P-007 which choice a PDF uses', () => {
  it('staff: the saved one, unless something is chosen for this PDF', async () => {
    const { service } = setup();
    expect((await service.clientPdfData(user('finance'), 's')).layout).toEqual(SAVED);
    expect((await service.clientPdfData(user('finance'), 's', NEXT)).layout).toEqual(NEXT);
  });

  it('the client portal: always the saved one', async () => {
    const { prisma } = setup();
    const render = jest.fn(async (..._args: unknown[]) => ({ buffer: Buffer.from(''), filename: 'a.pdf' }));
    const controller = new ClientSettlementsController(prisma as never, { render } as never);
    await controller.pdf({ id: 'u', companyId: 'c', companyName: 'Dala3', role: 'client_admin' } as never, 's', 'ar', { setHeader: jest.fn(), send: jest.fn() } as never);
    expect(render.mock.calls[0].slice(1)).toEqual(['ar', SAVED]);
  });
});

/**
 * Client report (contract SWC-2026-00004): "ممكن اصلاح مشكلة تعديل العقد — عندما اعدلها لا يتغير
 * العقد، أخطأت بحرف واريد اصلاحه لا يتغير شيء".
 *
 * The edit itself was saved, but the contract PDF is stored once and "Open PDF" serves that stored
 * file, so a one-letter fix in the company name (or any other field) never reached the PDF.
 * Editing a contract must re-render every PDF it already has, with the same document id/number.
 */
import { Prisma } from '@prisma/client';

import type { AuthPrincipal } from '../../common/auth/current-user.types';
import type { CompanyAccessService } from '../../common/company-access/company-access.service';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { FinalContractPdfService } from '../../pdf/final-contract-pdf.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { FinalContractsService } from './final-contracts.service';

const CONTRACT_ID = '11111111-1111-4111-8111-111111111111';
const COMPANY_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const COMPANY_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const USER_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const admin = { id: USER_ID, type: 'internal' } as unknown as AuthPrincipal;

function contractRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: CONTRACT_ID,
    companyId: COMPANY_A,
    contractNumber: 'SWC-2026-00004',
    issueDate: new Date('2026-11-28T00:00:00.000Z'),
    clientCompanyName: 'Teyar Al-Nahrain for General Servics',
    clientCompanyType: null,
    clientAddress: 'العراق بغداد',
    clientPhone: '009647703491866',
    clientEmail: 'teyaralnahrain@emdad.com',
    clientTaxId: null,
    clientSignatoryName: null,
    clientSignatoryTitle: null,
    rateStorage: new Prisma.Decimal(100),
    rateInboundHandling: new Prisma.Decimal(0),
    rateOutboundHandling: new Prisma.Decimal(0),
    rateValueAddedServices: new Prisma.Decimal(0),
    rateReturnProcessing: new Prisma.Decimal(0),
    createdBy: USER_ID,
    createdAt: new Date('2026-11-28T08:00:00.000Z'),
    updatedAt: new Date('2026-11-28T08:00:00.000Z'),
    company: { id: COMPANY_A, name: 'Teyar' },
    ...overrides,
  };
}

function pdfDoc(language: 'en' | 'ar', fileSize = 1000) {
  return {
    id: language === 'en' ? 'doc-en' : 'doc-ar',
    companyId: COMPANY_A,
    referenceType: 'final_contract',
    referenceId: CONTRACT_ID,
    documentNumber: 'SWC-2026-00004',
    fileName: `SWC-2026-00004-${language}.pdf`,
    filePath: `/storage/final-contracts/SWC-2026-00004-${language}.pdf`,
    language,
    fileSize,
    createdAt: new Date('2026-11-28T08:05:00.000Z'),
  };
}

/** A tiny in-memory stand-in for the contract row + its PDF document rows. */
function setup(opts: { languages: Array<'en' | 'ar'>; failLanguages?: Array<'en' | 'ar'> }) {
  let row = contractRow();
  let docs = opts.languages.map((l) => pdfDoc(l));

  const prisma = {
    finalContract: {
      findFirst: jest.fn(async () => row),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        row = { ...row, ...data };
        return row;
      }),
    },
    document: {
      findMany: jest.fn(async () => docs.map((d) => ({ ...d }))),
      updateMany: jest.fn(async ({ data }: { data: { companyId: string } }) => {
        docs = docs.map((d) => ({ ...d, companyId: data.companyId }));
        return { count: docs.length };
      }),
    },
  };

  /** What text each language's PDF was last rendered with. */
  const renderedName: Record<string, string> = {};
  for (const l of opts.languages) renderedName[l] = row.clientCompanyName as string;

  const contractPdf = {
    generateForContract: jest.fn(async (id: string, lang: 'en' | 'ar') => {
      if (opts.failLanguages?.includes(lang)) throw new Error('Chrome crashed');
      renderedName[lang] = row.clientCompanyName as string;
      docs = docs.map((d) => (d.language === lang ? { ...d, fileSize: 2222 } : d));
      const d = docs.find((x) => x.language === lang)!;
      return {
        id: d.id,
        documentNumber: d.documentNumber,
        pdfUrl: `/api/documents/${d.id}/file`,
        pdfPath: d.filePath,
        generatedAt: new Date(),
        language: lang,
      };
    }),
  };

  // Internal admin: sees every client, so no read filter.
  const companyAccess = {
    assertCompanyAccess: jest.fn(),
    getReadFilterCompanyId: jest.fn(() => undefined),
  };
  const realtime = { emitFinalContractChanged: jest.fn() };

  const service = new FinalContractsService(
    prisma as unknown as PrismaService,
    companyAccess as unknown as CompanyAccessService,
    realtime as unknown as RealtimeService,
    contractPdf as unknown as FinalContractPdfService,
  );

  return { service, prisma, contractPdf, renderedName, docs: () => docs };
}

describe('Editing a final contract refreshes its PDFs (client report SWC-2026-00004)', () => {
  it('a one-letter fix in the company name reaches both the English and the Arabic PDF', async () => {
    const t = setup({ languages: ['en', 'ar'] });

    await t.service.update(admin, CONTRACT_ID, {
      clientCompanyName: 'Teyar Al-Nahrain for General Services',
    });

    expect(t.renderedName.en).toBe('Teyar Al-Nahrain for General Services');
    expect(t.renderedName.ar).toBe('Teyar Al-Nahrain for General Services');
  });

  it('re-renders with force (same document id and number) and only after the new text is saved', async () => {
    const t = setup({ languages: ['en', 'ar'] });

    await t.service.update(admin, CONTRACT_ID, { clientAddress: 'العراق - بغداد - الكرادة' });

    expect(t.contractPdf.generateForContract).toHaveBeenCalledWith(
      CONTRACT_ID,
      'en',
      { force: true },
      USER_ID,
    );
    expect(t.contractPdf.generateForContract).toHaveBeenCalledWith(
      CONTRACT_ID,
      'ar',
      { force: true },
      USER_ID,
    );
    const savedAt = t.prisma.finalContract.update.mock.invocationCallOrder[0];
    for (const order of t.contractPdf.generateForContract.mock.invocationCallOrder) {
      expect(order).toBeGreaterThan(savedAt);
    }
  });

  it('price rows: changing a rate re-renders the PDF too', async () => {
    const t = setup({ languages: ['ar'] });

    await t.service.update(admin, CONTRACT_ID, { rateStorage: 150 });

    expect(t.contractPdf.generateForContract).toHaveBeenCalledTimes(1);
    expect(t.contractPdf.generateForContract).toHaveBeenCalledWith(
      CONTRACT_ID,
      'ar',
      { force: true },
      USER_ID,
    );
  });

  it('only languages that already have a PDF are re-rendered; none are created', async () => {
    const t = setup({ languages: ['ar'] });

    await t.service.update(admin, CONTRACT_ID, { clientPhone: '009647700000000' });

    const langs = t.contractPdf.generateForContract.mock.calls.map((c) => c[1]);
    expect(langs).toEqual(['ar']);
  });

  it('a contract with no PDF yet renders nothing on edit', async () => {
    const t = setup({ languages: [] });

    const result = await t.service.update(admin, CONTRACT_ID, { clientEmail: 'a@b.co' });

    expect(t.contractPdf.generateForContract).not.toHaveBeenCalled();
    expect(result.generationStatus).toBe('pending');
  });

  it('the response points at the refreshed files and reports no failure', async () => {
    const t = setup({ languages: ['en', 'ar'] });

    const result = await t.service.update(admin, CONTRACT_ID, {
      clientCompanyName: 'Teyar Al-Nahrain for General Services',
    });

    expect(result.clientCompanyName).toBe('Teyar Al-Nahrain for General Services');
    expect(result.en?.fileSize).toBe(2222);
    expect(result.ar?.fileSize).toBe(2222);
    expect(result.pdfRefreshFailed).toEqual([]);
  });

  it('if one PDF fails to render, the edit is still saved, the other PDF is refreshed, and the failed language is reported', async () => {
    const t = setup({ languages: ['en', 'ar'], failLanguages: ['en'] });

    const result = await t.service.update(admin, CONTRACT_ID, {
      clientCompanyName: 'Teyar Al-Nahrain for General Services',
    });

    expect(result.clientCompanyName).toBe('Teyar Al-Nahrain for General Services');
    expect(t.renderedName.ar).toBe('Teyar Al-Nahrain for General Services');
    expect(result.pdfRefreshFailed).toEqual(['en']);
  });

  it('moving the contract to another client moves its PDFs with it (who may download them)', async () => {
    const t = setup({ languages: ['en', 'ar'] });

    await t.service.update(admin, CONTRACT_ID, { companyId: COMPANY_B });

    expect(t.prisma.document.updateMany).toHaveBeenCalledWith({
      where: { referenceType: 'final_contract', referenceId: CONTRACT_ID },
      data: { companyId: COMPANY_B },
    });
    expect(t.docs().every((d) => d.companyId === COMPANY_B)).toBe(true);
  });

  it('keeping the same client does not touch document ownership', async () => {
    const t = setup({ languages: ['en'] });

    await t.service.update(admin, CONTRACT_ID, { companyId: COMPANY_A, clientPhone: '07700' });

    expect(t.prisma.document.updateMany).not.toHaveBeenCalled();
  });
});

/**
 * Guard for the contract-edit fix (client report SWC-2026-00004): when a contract is edited, its
 * existing PDF is re-rendered with `force`. That re-render must (a) read the contract's CURRENT
 * fields and (b) overwrite the stored file. `storage.write` keeps an existing file on purpose
 * (immutable GRN/DN PDFs), so using it here would silently keep serving the old text.
 */
import type { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';

import type { PrismaService } from '../common/prisma/prisma.service';
import type { RealtimeService } from '../modules/realtime/realtime.service';
import type { DocumentStorageService } from './document-storage.service';
import type { DocumentsService } from './documents.service';
import { formatUsd } from './final-contract-i18n';
import { FinalContractPdfService } from './final-contract-pdf.service';
import type { PdfService } from './pdf.service';

const CONTRACT_ID = '11111111-1111-4111-8111-111111111111';

function build() {
  const existing = {
    id: 'doc-ar',
    documentNumber: 'SWC-2026-00004',
    fileName: 'SWC-2026-00004-ar.pdf',
    filePath: '/storage/final-contracts/SWC-2026-00004-ar.pdf',
    createdAt: new Date('2026-11-28T08:05:00.000Z'),
    language: 'ar',
  };
  const contract = {
    id: CONTRACT_ID,
    companyId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    contractNumber: 'SWC-2026-00004',
    issueDate: new Date('2026-11-28T00:00:00.000Z'),
    clientCompanyName: 'Teyar Al-Nahrain for General Services',
    clientCompanyType: null,
    clientAddress: 'العراق - بغداد - الكرادة',
    clientPhone: '009647703491866',
    clientEmail: 'teyaralnahrain@emdad.com',
    clientTaxId: null,
    clientSignatoryName: null,
    clientSignatoryTitle: null,
    rateStorage: new Prisma.Decimal(150),
    rateInboundHandling: new Prisma.Decimal(0),
    rateOutboundHandling: new Prisma.Decimal(0),
    rateValueAddedServices: new Prisma.Decimal(0),
    rateReturnProcessing: new Prisma.Decimal(0),
    company: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Teyar' },
  };
  const stored = { fileName: existing.fileName, filePath: existing.filePath, hash: 'new', fileSize: 2222 };

  const prisma = { finalContract: { findUnique: jest.fn(async () => contract) } };
  const pdf = {
    logo: '',
    render: jest.fn(async (_template: string, _context: unknown, _footer?: unknown) =>
      Buffer.from('%PDF-new'),
    ),
  };
  const storage = {
    write: jest.fn(async (_type: unknown, _name: string, _buf: Buffer) => stored),
    replace: jest.fn(async (_type: unknown, _name: string, _buf: Buffer) => stored),
  };
  const documents = {
    findByReference: jest.fn(async () => existing),
    refreshFile: jest.fn(async (_id: string, _stored: unknown) => ({ ...existing, fileSize: 2222 })),
    create: jest.fn(),
  };
  const realtime = { emitDocumentGenerated: jest.fn() };
  const config = { get: () => undefined } as unknown as ConfigService;

  const service = new FinalContractPdfService(
    prisma as unknown as PrismaService,
    pdf as unknown as PdfService,
    storage as unknown as DocumentStorageService,
    documents as unknown as DocumentsService,
    realtime as unknown as RealtimeService,
    config,
  );
  return { service, pdf, storage, documents, existing };
}

describe('Final contract PDF re-render after an edit', () => {
  it('renders the contract as it is now (fixed company name, address, rate) in Arabic RTL', async () => {
    const t = build();

    await t.service.generateForContract(CONTRACT_ID, 'ar', { force: true }, null);

    const context = t.pdf.render.mock.calls[0][1] as {
      dir: string;
      client: { name: string; address: string };
      pricingRows: Array<{ rate: string }>;
    };
    expect(context.dir).toBe('rtl');
    expect(context.client.name).toBe('Teyar Al-Nahrain for General Services');
    expect(context.client.address).toBe('العراق - بغداد - الكرادة');
    // Arabic PDFs print Arabic-Indic digits (١٥٠٫٠٠), exactly as the client's printout shows.
    expect(context.pricingRows.map((r) => r.rate)).toContain(formatUsd(150, 'ar'));
  });

  it('overwrites the stored file and keeps the same document id and number', async () => {
    const t = build();

    const result = await t.service.generateForContract(CONTRACT_ID, 'ar', { force: true }, null);

    expect(t.storage.replace).toHaveBeenCalledWith(expect.anything(), t.existing.fileName, expect.any(Buffer));
    expect(t.storage.write).not.toHaveBeenCalled();
    expect(t.documents.refreshFile).toHaveBeenCalledWith(t.existing.id, expect.objectContaining({ fileSize: 2222 }));
    expect(t.documents.create).not.toHaveBeenCalled();
    expect(result?.id).toBe(t.existing.id);
    expect(result?.documentNumber).toBe('SWC-2026-00004');
  });
});

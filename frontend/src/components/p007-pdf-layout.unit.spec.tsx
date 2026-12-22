// @vitest-environment jsdom
/** P-007 (client 2026-12-22): the admin chooses the sorting and grouping of a client's PDF, for once or as that client's default. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ pdfLayout: vi.fn(), savePdfLayout: vi.fn(), clientCopyPdf: vi.fn() }));
const auth = vi.hoisted(() => ({ role: 'finance' }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('../api/settlements', () => ({ SettlementsApi: api }));
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ user: { role: auth.role } }) }));
vi.mock('./ToastProvider', () => ({ useToast: () => toast }));

import { COD_PDF_GROUPS, COD_PDF_SORTS, SETTLEMENT_PDF_GROUPS, SETTLEMENT_PDF_SORTS } from '../lib/pdf-layout';
import { SettlementClientPdf } from './finance/SettlementClientPdf';

const STANDARD = { sort: 'status', dir: 'asc', group: 'none' };
const company = { id: 'c', name: 'Dala3' };
const show = (isArabic = false, id = 's1', client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) =>
  render(
    <QueryClientProvider client={client}>
      <SettlementClientPdf id={id} isArabic={isArabic} />
    </QueryClientProvider>,
  );
const pick = (id: string, value: string) => fireEvent.change(screen.getByTestId(id), { target: { value } });

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:pdf');
  URL.revokeObjectURL = vi.fn();
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  auth.role = 'finance';
  api.pdfLayout.mockResolvedValue({ company, layout: STANDARD });
  api.savePdfLayout.mockImplementation(async (_id: string, layout: object) => ({ company, layout }));
  api.clientCopyPdf.mockResolvedValue({ blob: new Blob(['%PDF']), fileName: 'a.pdf' });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('P-007 the choices above the settlement PDF', () => {
  it('starts from the saved choice and makes the PDF once with it', async () => {
    show();
    await waitFor(() => expect(screen.getByTestId('pdf-sort')).toHaveValue('status'));
    await screen.findByTitle('Client copy');
    expect(api.clientCopyPdf.mock.calls).toEqual([['s1', 'en', STANDARD]]);
    expect(screen.getByTestId('pdf-save-default')).toBeDisabled();
  });

  it('a new choice remakes the PDF and saves nothing by itself', async () => {
    show();
    await screen.findByTestId('pdf-sort');
    pick('pdf-sort', 'date');
    await waitFor(() => expect(api.clientCopyPdf).toHaveBeenLastCalledWith('s1', 'en', { ...STANDARD, sort: 'date' }));
    expect(api.savePdfLayout).not.toHaveBeenCalled();
    expect(screen.getByText(/Only this PDF/)).toBeInTheDocument();
  });

  it('saves the choice for the client when asked', async () => {
    show();
    await screen.findByTestId('pdf-group');
    pick('pdf-group', 'city');
    fireEvent.click(screen.getByTestId('pdf-save-default'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Saved for Dala3.'));
    expect(api.savePdfLayout).toHaveBeenCalledWith('s1', { ...STANDARD, group: 'city' });
    expect(screen.getByTestId('pdf-save-default')).toBeDisabled();
  });

  it('a choice saved on one settlement is there on another of the same client, seen a moment ago, with one PDF request', async () => {
    let stored: object = STANDARD;
    api.pdfLayout.mockImplementation(async () => ({ company, layout: stored }));
    api.savePdfLayout.mockImplementation(async (_id: string, layout: object) => ({ company, layout: (stored = layout) }));
    // The app keeps answers for minutes.
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 180_000, gcTime: 1_200_000 } } });
    show(false, 'A', client);
    await screen.findByTitle('Client copy');
    cleanup();
    show(false, 'B', client);
    await screen.findByTestId('pdf-group');
    pick('pdf-group', 'city');
    fireEvent.click(screen.getByTestId('pdf-save-default'));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    cleanup();
    api.clientCopyPdf.mockClear();
    show(false, 'A', client);
    await screen.findByTitle('Client copy');
    expect(screen.getByTestId('pdf-group')).toHaveValue('city');
    expect(api.clientCopyPdf.mock.calls).toEqual([['A', 'en', { ...STANDARD, group: 'city' }]]);
  });

  it('says when saving failed and keeps the choice', async () => {
    api.savePdfLayout.mockRejectedValue(new Error('x'));
    show();
    await screen.findByTestId('pdf-group');
    pick('pdf-group', 'city');
    fireEvent.click(screen.getByTestId('pdf-save-default'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByTestId('pdf-group')).toHaveValue('city');
    expect(screen.getByTestId('pdf-save-default')).toBeEnabled();
  });

  it('someone who may only read can choose for one PDF, not save', async () => {
    auth.role = 'viewer';
    show();
    await screen.findByTestId('pdf-sort');
    expect(screen.queryByTestId('pdf-save-default')).toBeNull();
  });

  it('still shows the PDF when the choices cannot be loaded', async () => {
    api.pdfLayout.mockRejectedValue(new Error('x'));
    show();
    await screen.findByTitle('Client copy');
    expect(api.clientCopyPdf).toHaveBeenCalledWith('s1', 'en', undefined);
    expect(screen.queryByTestId('pdf-sort')).toBeNull();
  });

  it('names the direction by what is sorted, in Arabic too', async () => {
    show(true);
    const dir = await screen.findByTestId('pdf-dir');
    expect(within(dir).getByText('المسلّم أولاً')).toBeInTheDocument();
    pick('pdf-sort', 'date');
    expect(within(screen.getByTestId('pdf-dir')).getByText('الأحدث أولاً')).toBeInTheDocument();
  });
});

describe('P-007 the choices of both reports', () => {
  const values = (file: string, name: string) =>
    [...new RegExp(`${name} = \\[(.*?)\\]`, 's').exec(readFileSync(join(__dirname, '../../../backend/src/modules', file), 'utf8'))![1].matchAll(/'(\w+)'/g)].map((m) => m[1]);

  it('are the ones the server accepts, with Arabic and English names', () => {
    expect(SETTLEMENT_PDF_SORTS.map((x) => x.value)).toEqual(values('settlements/settlement-pdf-layout.ts', 'SETTLEMENT_PDF_SORTS'));
    expect(SETTLEMENT_PDF_GROUPS.map((x) => x.value)).toEqual(values('settlements/settlement-pdf-layout.ts', 'SETTLEMENT_PDF_GROUPS'));
    expect(COD_PDF_SORTS.map((x) => x.value)).toEqual(values('cod/cod-report-layout.ts', 'COD_REPORT_SORTS'));
    expect(COD_PDF_GROUPS.map((x) => x.value)).toEqual(values('cod/cod-report-layout.ts', 'COD_REPORT_GROUPS'));
    for (const x of [...SETTLEMENT_PDF_SORTS, ...SETTLEMENT_PDF_GROUPS, ...COD_PDF_SORTS, ...COD_PDF_GROUPS]) expect(x.ar).toMatch(/[؀-ۿ]/);
  });
});

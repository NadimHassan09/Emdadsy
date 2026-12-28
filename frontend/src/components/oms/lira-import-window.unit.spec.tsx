// @vitest-environment jsdom
/** D-166 (task A8): the staff's import window after the orders change currency. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CompaniesApi } from '../../api/companies';
import { OmsApi } from '../../api/oms';
import { ToastProvider } from '../ToastProvider';
import { OmsOrdersImportModal } from './OmsOrdersImportModal';

import { WMS_UI_LANGUAGE_STORAGE_KEY } from '../../lib/ui-i18n';

(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const order = (status: string, problems: object[]) => ({ key: 1, orderRef: null, recipientName: 'Sami', rowNumbers: [3], status, problems, corrections: [], choices: [], warnings: [] });
const preview = (o: object) => ({ totalRows: 1, ordersDetected: 1, ready: 1, needsChoice: 0, withErrors: 0, possibleDuplicates: 0, valuesCorrected: false, orders: [o] });
const wrongCurrency = () => Object.assign(new Error('x'), { code: 'IMPORT_TEMPLATE_CURRENCY' });
async function open(p: object, ar = false) {
  window.localStorage.setItem(WMS_UI_LANGUAGE_STORAGE_KEY, ar ? 'AR' : 'EN');
  vi.spyOn(CompaniesApi, 'list').mockResolvedValue([{ id: 'co-1', name: 'Trader One' }] as never);
  vi.spyOn(OmsApi, 'previewImport').mockResolvedValue(p as never);
  const sent = vi.spyOn(OmsApi, 'importOrders').mockRejectedValue(wrongCurrency());
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider><OmsOrdersImportModal open onClose={() => {}} onImported={() => {}} /></ToastProvider>
    </QueryClientProvider>,
  );
  const client = screen.getByLabelText(ar ? 'شركة العميل' : 'Client company');
  fireEvent.focus(client);
  const option = await screen.findByText('Trader One');
  fireEvent.pointerDown(option, { clientX: 10, clientY: 10 });
  fireEvent.pointerUp(option, { clientX: 10, clientY: 10 });
  fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(['x'], 'a.xlsx')] } });
  return { sent };
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.localStorage.clear(); });

describe('(A8) the import window', () => {
  it('the orders changed currency between the check and the import: the reason, the new template, and nothing left to import', async () => {
    const { sent } = await open(preview(order('ready', [])));
    fireEvent.click(await screen.findByRole('button', { name: /^import 1/i }));
    expect(await screen.findByText('The prices in this file are in another currency')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download the latest template' })).toBeEnabled();
    expect(sent).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByText('Sami')).not.toBeInTheDocument());
    for (const b of screen.getAllByRole('button', { name: /^import/i })) expect(b).toBeDisabled();
  });

  it.each([[false, 'must be whole', 'عدد صحيح'], [true, 'عدد صحيح', 'must be whole']])('a problem of a row is said in the reader\'s language (Arabic: %s)', async (ar, shown, hidden) => {
    await open(preview(order('error', [{ rowNumber: 3, field: 'unit_price', message: 'Price "1.5" must be whole. / السعر "1.5" عدد صحيح.' }])), ar);
    expect(await screen.findByText(new RegExp(shown))).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(hidden);
  });
});

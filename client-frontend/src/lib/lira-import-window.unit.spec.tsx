// @vitest-environment jsdom
/** D-166 (task A8): the import window of a shop after the orders change currency. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ClientOrderImportModal } from '../components/ClientOrderImportModal';
import * as api from '../services/clientOrderImport';


const order = (status: string, problems: object[]) => ({ key: 1, orderRef: null, recipientName: 'Sami', rowNumbers: [3], status, problems, corrections: [], choices: [], warnings: [] });
const preview = (o: object) => ({ totalRows: 1, ordersDetected: 1, ready: 1, needsChoice: 0, withErrors: 0, possibleDuplicates: 0, valuesCorrected: false, orders: [o] });
const wrongCurrency = () => Object.assign(new Error('x'), { code: 'IMPORT_TEMPLATE_CURRENCY' });
async function open(p: object, ar = false) {
  window.localStorage.setItem('client-ui-language', ar ? 'AR' : 'EN');
  vi.spyOn(api, 'previewClientOnlineOrders').mockResolvedValue(p as never);
  const sent = vi.spyOn(api, 'importClientOrders').mockRejectedValue(wrongCurrency());
  render(
    <QueryClientProvider client={new QueryClient()}><ClientOrderImportModal open kind="oms" onClose={() => {}} onImported={() => {}} /></QueryClientProvider>,
  );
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

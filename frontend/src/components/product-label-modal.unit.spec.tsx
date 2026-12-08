// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const listLots = vi.fn();
const downloadLabel = vi.fn();
vi.mock('../api/products', () => ({
  ProductsApi: { listLots: (...a: unknown[]) => listLots(...a), downloadLabel: (...a: unknown[]) => downloadLabel(...a) },
}));
vi.mock('./ToastProvider', () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn() }) }));

import { ProductLabelModal } from './ProductLabelModal';

const product = { id: 'p1', name: 'Coffee', sku: 'COF-1' };

describe('ProductLabelModal', () => {
  beforeEach(() => {
    listLots.mockReset();
    downloadLabel.mockReset().mockResolvedValue(undefined);
  });
  afterEach(cleanup);

  it('product with no lots: prints the product label straight away', async () => {
    listLots.mockResolvedValue([]);
    const onClose = vi.fn();
    render(<ProductLabelModal open product={product} onClose={onClose} />);
    await waitFor(() => expect(listLots).toHaveBeenCalledWith('p1'));
    expect(screen.queryByRole('combobox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Print label/ }));
    await waitFor(() => expect(downloadLabel).toHaveBeenCalledWith('p1', undefined));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('product with lots: lets the user pick a lot', async () => {
    listLots.mockResolvedValue([{ id: 'l1', lotNumber: 'LOT-1', expiryDate: '2027-03-05T00:00:00.000Z' }]);
    render(<ProductLabelModal open product={product} onClose={() => undefined} />);
    const select = await screen.findByRole('combobox');
    expect(screen.getByRole('option', { name: /LOT-1 · 2027-03-05/ })).toBeInTheDocument();
    fireEvent.change(select, { target: { value: 'l1' } });
    fireEvent.click(screen.getByRole('button', { name: /Print label/ }));
    await waitFor(() => expect(downloadLabel).toHaveBeenCalledWith('p1', 'l1'));
  });
});

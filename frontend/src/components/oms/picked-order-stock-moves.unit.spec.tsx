// @vitest-environment jsdom
/**
 * Owner 2026-12-11 (option A): a product change on a picked order shows where to take the extra units
 * and where to put removed units back (location + lot), before and after saving.
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { OmsStockInstruction } from '../../api/oms';
import { OmsStockMoves } from './OmsStockMoves';

afterEach(cleanup);

const take: OmsStockInstruction = {
  action: 'take', productId: 'p1', sku: 'SKU-1', productName: 'Widget', quantity: '2', location: 'WH1/A-01', lot: 'L-100', expiry: '2027-03-01',
};
const back: OmsStockInstruction = {
  action: 'put_back', productId: 'p2', sku: 'SKU-2', productName: 'Gadget', quantity: '1', location: 'WH1/B-01', lot: null, expiry: null,
};

describe('OmsStockMoves', () => {
  it('shows nothing when no stock moves', () => {
    const { container } = render(<OmsStockMoves instructions={[]} isArabic={false} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('lists take-from and put-back with location, lot and expiry', () => {
    render(<OmsStockMoves instructions={[take, back]} isArabic={false} />);
    expect(screen.getByText('Take from')).toBeInTheDocument();
    expect(screen.getByText('Put back to')).toBeInTheDocument();
    expect(screen.getByTestId('stock-move-take')).toHaveTextContent('2 × SKU-1 — Widget (location WH1/A-01 · lot L-100 · exp. 2027-03-01)');
    expect(screen.getByTestId('stock-move-put_back')).toHaveTextContent('1 × SKU-2 — Gadget (location WH1/B-01)');
    expect(screen.getByTestId('oms-stock-moves')).toHaveTextContent('already picked');
  });

  it('after saving says Saved, and in Arabic', () => {
    render(<OmsStockMoves instructions={[take]} saved isArabic />);
    expect(screen.getByTestId('oms-stock-moves')).toHaveTextContent('تم الحفظ');
    expect(screen.getByText('خذ من')).toBeInTheDocument();
  });

  it('a shortage is shown as an alert', () => {
    render(
      <OmsStockMoves
        instructions={[]}
        shortages={[{ productId: 'p1', sku: 'SKU-1', name: 'Widget', missing: '3', available: '1' }]}
        isArabic={false}
      />,
    );
    expect(screen.getByTestId('stock-move-shortage')).toHaveTextContent('SKU-1 — Widget: 3 missing (free 1)');
  });
});

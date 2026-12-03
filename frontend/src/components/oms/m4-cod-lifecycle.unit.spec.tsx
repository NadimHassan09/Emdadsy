// @vitest-environment jsdom
/** Milestone 4: COD status wording (FIN-0054) and the partially delivered badge (FIN-0222). */
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { COD_STATUS_LABELS } from '../../api/oms';
import { codStatusLabel } from '../../lib/oms-cod-scan-review';
import { OmsStatusBadge } from './OmsStatusBadge';

afterEach(cleanup);

describe('Milestone 4 admin COD lifecycle', () => {
  it('FIN-0222 a delivered order with a completed return shows a Partially delivered badge beside Delivered', () => {
    render(<OmsStatusBadge status="delivered" partiallyDelivered isArabic={false} />);
    expect(screen.getByText('Partially delivered')).toBeInTheDocument();
    cleanup();
    render(<OmsStatusBadge status="delivered" isArabic={false} />);
    expect(screen.queryByText('Partially delivered')).toBeNull();
  });

  it('FIN-0222 the order list and the order detail pass the marker to the badge', () => {
    for (const page of ['OmsOrdersListPage.tsx', 'OmsOrderDetailPage.tsx']) {
      const src = readFileSync(resolve(__dirname, '../../pages', page), 'utf8');
      expect(src, page).toMatch(/partiallyDelivered=\{(row|order)\.partiallyDelivered\}/);
    }
  });

  it('FIN-0054 every COD status has one wording; legacy paid out reads "Paid out before settlements"', () => {
    expect(codStatusLabel('paid_out', false)).toBe('Paid out before settlements');
    expect(codStatusLabel('invalidated', false)).toBe('Invalidated (delivery reverted)');
    expect(Object.keys(COD_STATUS_LABELS).sort()).toEqual(
      ['available', 'invalidated', 'paid_out', 'pending', 'returned', 'settled'],
    );
  });

  it('FIN-0042 a failed COD generation shows its reason on the order with Retry COD', () => {
    const src = readFileSync(resolve(__dirname, '../../pages/OmsOrderDetailPage.tsx'), 'utf8');
    expect(src).toContain('data-testid="cod-generation-failed"');
    expect(src).toContain('order.codGenerationError');
    expect(src).toContain('Retry COD');
  });
});

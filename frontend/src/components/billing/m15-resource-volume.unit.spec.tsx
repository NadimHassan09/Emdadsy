// @vitest-environment jsdom
/**
 * Milestone 15: resource volume is informational (FIN-0151) and the automatic exchange rate is
 * retired (FIN-0221); D-160 replaced it with the rate of the money module.
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { missingDimensionsText, VOLUME_INFORMATIONAL_NOTE } from '../../lib/storage-volume';
import { VolumeAllocationPanel } from './VolumeAllocationPanel';

afterEach(cleanup);

const src = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8');

describe('Milestone 15 admin views', () => {
  it('FIN-0151 the plan storage panel shows consumption and flags products without dimensions', () => {
    render(
      <VolumeAllocationPanel
        storage={{
          companyId: 'c',
          usedStorageCbm: '5.4',
          reservedStorageCbm: '10',
          remainingStorageCbm: '4.6',
          storageUsagePercent: 54,
          basis: 'inventory_product_cbm',
          informational: true,
          missingDimensionProducts: [
            { productId: 'p2', sku: 'M15-B', name: 'No width', quantity: 10 },
            { productId: 'p3', sku: 'M15-C', name: 'Zero height', quantity: 3 },
          ],
        }}
      />,
    );
    expect(screen.getByText('5.4 CBM')).toBeInTheDocument();
    expect(screen.getByText(VOLUME_INFORMATIONAL_NOTE)).toBeInTheDocument();
    expect(screen.getByText(missingDimensionsText(2))).toBeInTheDocument();
    expect(screen.getByText(/M15-B/)).toBeInTheDocument();
    expect(screen.getByText(/M15-C/)).toBeInTheDocument();
  });

  it('FIN-0151 the flag reads correctly for one and many products, and is empty for none', () => {
    expect(missingDimensionsText(0)).toBe('');
    expect(missingDimensionsText(1)).toBe('1 product in stock has no dimensions and counts as 0 m³. Add its length, width and height.');
    expect(missingDimensionsText(3)).toBe('3 products in stock have no dimensions and count as 0 m³. Add their length, width and height.');
  });

  it('FIN-0151 no admin screen turns volume into an invoice line or a price', () => {
    const panel = src('components/billing/InvoiceBreakdownPanel.tsx');
    expect(panel).not.toMatch(/storage_fee/);
    expect(panel).not.toMatch(/rateUsd/);
    expect(panel).not.toMatch(/\/m³/);
    // The invoice summary's client total never includes storage (it used to add the priced amount).
    expect(panel).not.toMatch(/storagePreview\??\.amount/);
    expect(panel).not.toMatch(/grand\.storage/);
    expect(src('pages/billing/BillingOnDemandInvoicePage.tsx')).not.toMatch(/rateUsd|r\.amount/);
  });

  it('FIN-0221, changed by D-160: the retired source test stays gone; a rate comes from the money module only', () => {
    const page = src('components/shipping/ExchangeRatePanel.tsx');
    expect(page).toMatch(/MoneyApi\.saveRate/);
    expect(page).not.toMatch(/ShippingApi|testFxSource/);
    expect(src('api/shipping.ts')).not.toMatch(/test-source/);
  });
});

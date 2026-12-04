import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  ledgerMovementCategory,
  ledgerMovementLabel,
  ledgerReferenceAdminPath,
} from './ledger-display';

describe('M1-04 Inventory Stock Movement & Ledger Display', () => {
  it('differentiates OMS orders from standalone outbound orders', () => {
    expect(ledgerMovementCategory('outbound_pick', false)).toBe('outbound');
    expect(ledgerMovementCategory('outbound_pick', true)).toBe('oms');
    expect(ledgerMovementCategory('oms')).toBe('oms');
    expect(ledgerMovementCategory('adjustment_negative')).toBe('adjustment');
    expect(ledgerMovementCategory('adjustment_positive')).toBe('adjustment');
    expect(ledgerMovementCategory('putaway')).toBe('transfer');
  });

  it('localizes movement labels in English and Arabic', () => {
    expect(ledgerMovementLabel('oms', false)).toBe('OMS');
    expect(ledgerMovementLabel('oms', true)).toBe('طلب OMS');
    expect(ledgerMovementLabel('outbound', false)).toBe('Outbound');
    expect(ledgerMovementLabel('outbound', true)).toBe('صادر');
    expect(ledgerMovementLabel('adjustment', false)).toBe('Adjustment');
    expect(ledgerMovementLabel('adjustment', true)).toBe('تعديل');
  });

  it('links OMS outbound rows to /orders/oms/:id and cycle_count rows to /cycle-count/:id', () => {
    expect(ledgerReferenceAdminPath('outbound_order', 'ob-1', 'oms-9')).toBe('/orders/oms/oms-9');
    expect(ledgerReferenceAdminPath('outbound_order', 'ob-1', null)).toBe('/orders/outbound/ob-1');
    expect(ledgerReferenceAdminPath('cycle_count', 'cc-7')).toBe('/cycle-count/cc-7');
  });

  it('merges Logs + Stock Movement into one Stock Movement tab with chart, Adjustment & OMS filters', () => {
    const src = readFileSync(
      resolve(__dirname, '../pages/InventoryProductDetailPage.tsx'),
      'utf8',
    );
    expect(src).not.toContain("{ id: 'logs', en: 'Logs'");
    expect(src).toContain("{ id: 'stock-movement', en: 'Stock Movement', ar: 'حركة المخزون' }");
    expect(src).toContain('<StockLevelChart');
    expect(src).toContain("value: 'adjustment'");
    expect(src).toContain("value: 'oms'");
  });
});

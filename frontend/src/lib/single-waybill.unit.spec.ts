import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('../api/client', () => ({ api: { get: (...a: unknown[]) => get(...a) }, PageResult: {} }));

import { OmsApi } from '../api/oms';
import { singleWaybillBlockedText } from './oms-waybill-selection';

/**
 * Production 2026-12-13: on the waybill page of an order the server would not print, the label was
 * still shown, then "Download PDF" failed with a bare "Failed to download waybill PDF" (the server's
 * reason, sent as a JSON body inside a Blob, was never read). The page and the order-list window now
 * read the server's own answer (`waybill`) and say why, and a refused download shows the server's text.
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const SERVER_TEXT = 'No waybill for OMS-2026-11024: not ready to ship yet / لم يصبح جاهزاً للشحن بعد';

describe('SW1 — the page knows when the server will not print the waybill', () => {
  it('printable (or an old server without the answer) → nothing to say', () => {
    expect(singleWaybillBlockedText({ orderNumber: 'A', waybill: { printable: true, reason: null } }, false)).toBeNull();
    expect(singleWaybillBlockedText({ orderNumber: 'A' }, false)).toBeNull();
  });

  it('not ready → names the order and when the waybill becomes available, in both languages', () => {
    const data = { orderNumber: 'OMS-1', waybill: { printable: false, reason: 'not_ready_to_ship' as const } };
    expect(singleWaybillBlockedText(data, false)).toMatch(/OMS-1.*not ready to ship yet/);
    expect(singleWaybillBlockedText(data, true)).toMatch(/OMS-1.*لم يصبح جاهزاً للشحن بعد/);
  });

  it('carrier order without its tracking number → says it is waiting for the carrier', () => {
    const data = { orderNumber: 'OMS-2', waybill: { printable: false, reason: 'awaiting_carrier_tracking' as const } };
    expect(singleWaybillBlockedText(data, false)).toMatch(/waiting for the carrier's tracking number/);
  });
});

describe('SW2 — a refused download shows the server reason, not a bare failure', () => {
  beforeEach(() => get.mockReset());

  const refusal = () => ({
    response: { status: 400, data: new Blob([JSON.stringify({ error: { message: SERVER_TEXT } })], { type: 'application/json' }) },
  });

  it('downloadWaybillPdf rejects with the server text', async () => {
    get.mockRejectedValueOnce(refusal());
    await expect(OmsApi.downloadWaybillPdf('id-1', 'OMS-2026-11024')).rejects.toThrow(SERVER_TEXT);
  });

  it('waybillPdfBlob (print) rejects with the server text', async () => {
    get.mockRejectedValueOnce(refusal());
    await expect(OmsApi.waybillPdfBlob('id-1')).rejects.toThrow(SERVER_TEXT);
  });
});

describe('SW3 — page and window use the answer: banner, Download and Print disabled', () => {
  it.each(['../pages/OmsWaybillPage.tsx', '../components/oms/OmsWaybillModal.tsx'])('%s', (file) => {
    const src = read(file);
    expect(src).toContain('singleWaybillBlockedText(');
    // Download and Print are disabled while the server says no.
    expect((src.match(/disabled=\{[^}]*blocked/g) ?? []).length).toBeGreaterThanOrEqual(2);
    // The alert shows the error text the API now carries.
    expect(src).not.toMatch(/alert\(isArabic \? 'فشل تحميل ملف PDF للبوليصة' : 'Failed to download waybill PDF'\)/);
  });
});

import { test, expect } from '@playwright/test';
import { note } from '../../lib/tags';
import { ctx, call, blocked, itemsOf, pdfMediaBox } from './_h';

/** E2E-X-006: every printable output is a real PDF with the right page size. EN/AR text equality needs PDF text extraction (not automated). */
test('[E2E-X-006] Print/PDF outputs (picking list, waybill, GRN, DN, final contract, invoice, COD export) are PDFs with correct page size @nonblocking @P1', async () => {
  note('S print', 'each reachable output returns %PDF; waybill ≈ 10×15 cm (283×425 pt); A4 documents ≈ 595×842 pt when the media box is readable; outputs without fixtures are listed in annotation "not-covered"', []);
  const a = await ctx('SUPERADMIN');
  const covered: string[] = []; const missing: string[] = []; const bad: string[] = [];
  const check = async (label: string, path: string, size?: [number, number]) => {
    const r = await call(a, 'GET', path);
    if (r.status === 404 || r.status === 204) { missing.push(label); return; }
    if (r.status !== 200 || r.buf.subarray(0, 4).toString() !== '%PDF') { bad.push(`${label}: HTTP ${r.status}`); return; }
    covered.push(label);
    const mb = pdfMediaBox(r.buf);
    if (size && mb) { const w = mb[2] - mb[0], h = mb[3] - mb[1]; if (Math.abs(w - size[0]) > 8 || Math.abs(h - size[1]) > 8) bad.push(`${label}: page ${w.toFixed(0)}x${h.toFixed(0)} expected ${size.join('x')}`); }
  };
  const o = itemsOf((await call(a, 'GET', 'oms/orders?limit=1')).data)[0];
  if (o) { await check('waybill', `oms/orders/${o.id}/waybill/pdf`, [283.5, 425.2]); await check('instructions (picking)', `oms/orders/${o.id}/instructions/pdf`, [595.3, 841.9]); } else missing.push('waybill', 'instructions');
  const inv = itemsOf((await call(a, 'GET', 'billing/invoices?limit=1')).data)[0];
  if (inv) await check('invoice', `billing/invoices/${inv.id}/pdf`, [595.3, 841.9]); else missing.push('invoice');
  await check('COD export', 'cod/records/export.pdf');
  for (const d of itemsOf((await call(a, 'GET', 'documents?limit=100')).data).slice(0, 100)) {
    const t = String(d.type ?? d.documentType ?? '');
    if (/grn|dn|final/i.test(t) && !covered.includes(t)) await check(t, `documents/${d.id}/file`, [595.3, 841.9]);
  }
  test.info().annotations.push({ type: 'covered', description: covered.join(', ') });
  test.info().annotations.push({ type: 'not-covered', description: missing.join(', ') || 'none' });
  expect(bad, 'broken or wrongly sized outputs').toEqual([]);
  if (!covered.length) blocked('no printable output available to fetch');
});

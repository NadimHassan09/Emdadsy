import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  ONLINE_ORDERS_IMPORT_ACCEPT,
  onlineOrdersTemplateNotice,
  templateProblemMessage,
  templateProblemOf,
} from '../../../shared/lib/order-import-template';

/**
 * M2-04 — the client portal tells traders to fill online orders in the EMDAD Excel template,
 * accepts only that file, and says what to do when an old or foreign file is uploaded.
 */
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const modal = read('../components/ClientOrderImportModal.tsx');
const apiClient = read('../services/apiClient.ts');

const apiError = (code?: string) => Object.assign(new Error('x'), code ? { code } : {});

describe('M2-04 online-orders template in the client portal', () => {
  it('C1: knows the two template problems the server reports, and nothing else', () => {
    expect(templateProblemOf(apiError('IMPORT_TEMPLATE_REQUIRED'))).toBe('required');
    expect(templateProblemOf(apiError('IMPORT_TEMPLATE_OUTDATED'))).toBe('outdated');
    expect(templateProblemOf(apiError('VALIDATION_ERROR'))).toBeNull();
    expect(templateProblemOf(apiError())).toBeNull();
    expect(templateProblemOf('boom')).toBeNull();
    expect(templateProblemOf(null)).toBeNull();
  });

  it('C2: the file picker offers only Excel .xlsx files for online orders', () => {
    expect(ONLINE_ORDERS_IMPORT_ACCEPT).toMatch(/\.xlsx/);
    expect(ONLINE_ORDERS_IMPORT_ACCEPT).not.toMatch(/csv|\.xls(,|$)/);
  });

  it.each(['en', 'ar'] as const)('C3: the notice (%s) says to use our template and that other files are refused', (lang) => {
    const n = onlineOrdersTemplateNotice(lang);
    expect(n.title.length).toBeGreaterThan(5);
    if (lang === 'en') {
      expect(`${n.title} ${n.body}`).toMatch(/EMDAD/);
      expect(n.body).toMatch(/template/i);
      expect(n.body).toMatch(/not accepted/i);
    } else {
      expect(`${n.title} ${n.body}`).toMatch(/قالب/);
      expect(n.body).toMatch(/لا تُقبل|لن تُقبل|غير مقبولة/);
    }
  });

  it.each(['en', 'ar'] as const)('C4: each problem (%s) tells the trader to download the newest template', (lang) => {
    for (const p of ['required', 'outdated'] as const) {
      const m = templateProblemMessage(p, lang);
      expect(m.title.length).toBeGreaterThan(5);
      expect(m.body).toMatch(lang === 'en' ? /download/i : /نزّل|تنزيل|حمّل/);
    }
    expect(templateProblemMessage('outdated', 'en').body).toMatch(/older|newest|latest/i);
  });

  it('C7 (D-166): a file whose prices are in the other currency has its own message: new template, type the prices again', () => {
    expect(templateProblemOf(apiError('IMPORT_TEMPLATE_CURRENCY'))).toBe('currency');
    const en = templateProblemMessage('currency', 'en');
    const ar = templateProblemMessage('currency', 'ar');
    expect(`${en.title} ${en.body}`).toMatch(/another currency[\s\S]*download/i);
    expect(en.body).toMatch(/again/i);
    expect(`${ar.title} ${ar.body}`).toMatch(/عملة[\s\S]*نزّل/);
    expect(JSON.stringify([en, ar])).not.toMatch(/SYP_NEW|rate|سعر الصرف/);
  });

  it('C5: the upload window uses the shared template rules for online orders', () => {
    expect(modal).toMatch(/onlineOrdersTemplateNotice/);
    expect(modal).toMatch(/templateProblemOf/);
    expect(modal).toMatch(/ONLINE_ORDERS_IMPORT_ACCEPT/);
    expect(modal).not.toMatch(/order_number become one order/);
  });

  it('C6: API errors keep their code so the window can recognise template problems', () => {
    expect(apiClient).toMatch(/error\?\.code/);
  });
});

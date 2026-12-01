import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn();
vi.mock('../services/apiClient', () => ({ apiClient: { post: (...a: unknown[]) => post(...a), get: vi.fn() } }));

import {
  choicePrompt,
  choicesPayload,
  confirmImportLabel,
  correctionsNotice,
  importFieldLabel,
  possibleDuplicateText,
  previewStatusLabel,
  withPick,
} from '../../../shared/lib/order-import-preview';
import { importClientOrders, previewClientOnlineOrders } from '../services/clientOrderImport';

/**
 * M2-04 part 2 — the client portal checks an online-orders file first (preview), lets the trader
 * settle the names that need a choice, then imports the ready orders.
 * Cases approved with the user on 2026-12-01 (V1–V5), both languages.
 */
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
// The window and the preview panel it shows.
const modal = read('../components/ClientOrderImportModal.tsx') + read('../components/ImportPreviewPanel.tsx');

const file = () => new File(['x'], 'orders.xlsx');
const sentForm = () => post.mock.calls[0]![1] as FormData;

describe('M2-04 part 2: preview texts (shared by both portals)', () => {
  it('V4: the corrections notice says the values were corrected and should not happen with the drop-downs', () => {
    const en = correctionsNotice('en');
    expect(`${en.title}. ${en.body}`).toContain("Some values didn't come from the template lists");
    expect(en.body).toContain('We corrected them below, please check.');
    expect(en.body).toContain("This shouldn't happen when you pick from the drop-downs.");
    const ar = correctionsNotice('ar');
    expect(`${ar.title} ${ar.body}`).toMatch(/قوائم القالب/);
    expect(ar.body).toMatch(/القوائم المنسدلة/);
  });

  it.each(['en', 'ar'] as const)('V1: each order status has a label (%s)', (lang) => {
    const labels = (['ready', 'needs_choice', 'error'] as const).map((s) => previewStatusLabel(s, lang));
    expect(new Set(labels).size).toBe(3);
    for (const l of labels) expect(l.length).toBeGreaterThan(2);
    if (lang === 'en') expect(labels).toEqual(['Ready', 'Needs your choice', 'Has errors']);
  });

  it.each(['en', 'ar'] as const)('V1: the columns a problem can sit in are named (%s)', (lang) => {
    for (const f of ['governorate', 'city', 'neighborhood', 'payment_method', 'recipient_phone', 'sku', 'ship_date']) {
      const label = importFieldLabel(f, lang);
      expect(label).not.toBe(f);
      expect(label.length).toBeGreaterThan(2);
    }
    expect(importFieldLabel('something_new', 'en')).toBe('something_new');
  });

  it('A2/A3: a suggestion asks to confirm; a choice asks to pick', () => {
    const suggested = { rowNumber: 3, field: 'governorate' as const, input: 'السويدا', kind: 'suggested' as const, options: ['السويداء'] };
    const choose = { rowNumber: 4, field: 'city' as const, input: 'الحاضب', kind: 'choose' as const, options: ['الحاجب', 'الحاضر'] };
    expect(choicePrompt(suggested, 'en')).toMatch(/Did you mean/);
    expect(choicePrompt(suggested, 'en')).toContain('السويدا');
    expect(choicePrompt(choose, 'en')).toMatch(/Pick the city/i);
    expect(choicePrompt(choose, 'ar')).toContain('الحاضب');
  });

  it('V5: a possible duplicate names the existing order and says it will still be imported', () => {
    expect(possibleDuplicateText(['ORD-77'], 'en')).toMatch(/ORD-77/);
    expect(possibleDuplicateText(['ORD-77'], 'en')).toMatch(/still be imported/i);
    expect(possibleDuplicateText(['ORD-77', 'ORD-78'], 'ar')).toMatch(/ORD-78/);
  });

  it.each([
    ['en', 1, /Import 1 ready order$/],
    ['en', 3, /Import 3 ready orders/],
    ['ar', 1, /^استيراد طلب جاهز واحد$/],
    ['ar', 2, /^استيراد طلبين جاهزين$/],
    ['ar', 3, /^استيراد 3 طلبات جاهزة$/],
    ['ar', 11, /^استيراد 11 طلباً جاهزاً$/],
  ] as const)('V3: the confirm button says how many ready orders will be imported (%s, %i)', (lang, n, re) => {
    expect(confirmImportLabel(n, lang)).toMatch(re);
  });
});

describe('M2-04 part 2: the trader’s picks', () => {
  it('V3: picks are sent as a list of row, column and value', () => {
    let picks = withPick({}, 4, 'city', 'الحاضر');
    picks = withPick(picks, 3, 'governorate', 'السويداء');
    expect(JSON.parse(choicesPayload(picks))).toEqual([
      { row: 3, field: 'governorate', value: 'السويداء' },
      { row: 4, field: 'city', value: 'الحاضر' },
    ]);
    expect(choicesPayload({})).toBe('[]');
  });

  it('changing a governorate or city drops the pick below it on the same order', () => {
    let picks = withPick({}, 4, 'city', 'الحاضر');
    picks = withPick(picks, 4, 'neighborhood', 'العيس');
    picks = withPick(picks, 9, 'city', 'أتارب');
    picks = withPick(picks, 4, 'city', 'الحاجب');
    expect(JSON.parse(choicesPayload(picks))).toEqual([
      { row: 4, field: 'city', value: 'الحاجب' },
      { row: 9, field: 'city', value: 'أتارب' },
    ]);
    picks = withPick(picks, 4, 'governorate', 'حلب');
    expect(JSON.parse(choicesPayload(picks))).toEqual([
      { row: 4, field: 'governorate', value: 'حلب' },
      { row: 9, field: 'city', value: 'أتارب' },
    ]);
  });
});

describe('M2-04 part 2: client portal calls and window', () => {
  beforeEach(() => {
    post.mockReset();
    post.mockResolvedValue({ data: { orders: [] } });
  });

  it('V1: the preview sends the file and the picks to the preview endpoint', async () => {
    await previewClientOnlineOrders(file(), '[{"row":4,"field":"city","value":"الحاضر"}]');
    expect(post).toHaveBeenCalledWith('/oms/orders/import/preview', expect.any(FormData));
    expect(sentForm().get('file')).toBeInstanceOf(File);
    expect(sentForm().get('choices')).toBe('[{"row":4,"field":"city","value":"الحاضر"}]');
  });

  it('V3: confirming re-sends the same file with the picks', async () => {
    await importClientOrders('oms', file(), '[]');
    expect(post).toHaveBeenCalledWith('/oms/orders/import', expect.any(FormData));
    expect(sentForm().get('choices')).toBe('[]');
  });

  it('inbound and outbound imports send no picks', async () => {
    await importClientOrders('inbound', file());
    expect(sentForm().get('choices')).toBeNull();
  });

  it('V1–V5: the online-orders window previews first and uses the shared texts', () => {
    expect(modal).toMatch(/previewClientOnlineOrders/);
    expect(modal).toMatch(/correctionsNotice/);
    expect(modal).toMatch(/choicesPayload/);
    expect(modal).toMatch(/confirmImportLabel/);
    expect(modal).toMatch(/possibleDuplicateText/);
  });
});

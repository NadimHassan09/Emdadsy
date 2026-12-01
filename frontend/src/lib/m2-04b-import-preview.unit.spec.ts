// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn();
vi.mock('../api/client', () => ({ api: { post: (...a: unknown[]) => post(...a), get: vi.fn() }, PageResult: {} }));

import { OmsApi } from '../api/oms';

/**
 * M2-04 part 2 — the admin imports a client's online orders the same way as the client:
 * preview first, settle the names that need a choice, then import the ready orders.
 */
// jsdom replaces import.meta.url's scheme, so resolve from the app root (as m2-09 does).
// The window and the preview panel it shows.
const modal = ['OmsOrdersImportModal.tsx', 'OmsImportPreviewPanel.tsx']
  .map((f) => readFileSync(resolve(process.cwd(), 'src/components/oms', f), 'utf8'))
  .join('\n');

const file = () => new File(['x'], 'orders.xlsx');
const sentForm = () => post.mock.calls[0]![1] as FormData;

describe('M2-04 part 2: admin preview', () => {
  beforeEach(() => {
    post.mockReset();
    post.mockResolvedValue({ data: { orders: [] } });
  });

  it('V1: the preview sends the file, the client company and the picks', async () => {
    await OmsApi.previewImport(file(), 'company-7', '[{"row":4,"field":"city","value":"الحاضر"}]');
    expect(post).toHaveBeenCalledWith('/oms/orders/import/preview', expect.any(FormData));
    expect(sentForm().get('companyId')).toBe('company-7');
    expect(sentForm().get('choices')).toBe('[{"row":4,"field":"city","value":"الحاضر"}]');
  });

  it('V3: confirming re-sends the file with the picks', async () => {
    await OmsApi.importOrders(file(), 'company-7', '[]');
    expect(post).toHaveBeenCalledWith('/oms/orders/import', expect.any(FormData));
    expect(sentForm().get('companyId')).toBe('company-7');
    expect(sentForm().get('choices')).toBe('[]');
  });

  it('V1–V5: the window previews first and uses the shared texts', () => {
    expect(modal).toMatch(/OmsApi\.previewImport/);
    expect(modal).toMatch(/correctionsNotice/);
    expect(modal).toMatch(/choicesPayload/);
    expect(modal).toMatch(/confirmImportLabel/);
    expect(modal).toMatch(/possibleDuplicateText/);
  });
});

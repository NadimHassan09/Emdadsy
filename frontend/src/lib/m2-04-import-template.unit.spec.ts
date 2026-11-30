// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('../api/client', () => ({ api: { get: (...a: unknown[]) => get(...a) }, PageResult: {} }));

import { OmsApi } from '../api/oms';

/**
 * M2-04 — admin import of a client's online orders: the template is the client's own
 * (their products in the SKU list), and only that template is accepted.
 */
// jsdom replaces import.meta.url's scheme, so resolve from the app root (as m2-09 does).
const modal = readFileSync(resolve(process.cwd(), 'src/components/oms/OmsOrdersImportModal.tsx'), 'utf8');

describe('M2-04 admin online-orders import', () => {
  beforeEach(() => {
    get.mockReset();
    get.mockResolvedValue({
      data: new Blob(['x']),
      headers: { 'content-disposition': 'attachment; filename="EMDAD-online-orders-template.xlsx"' },
    });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
  });

  it("A1: downloads the template for the chosen client company", async () => {
    await OmsApi.downloadImportTemplate('company-7');
    expect(get).toHaveBeenCalledWith(
      '/oms/orders/import/template',
      expect.objectContaining({ params: { companyId: 'company-7' }, responseType: 'blob' }),
    );
  });

  it('A2: the window uses the shared template notice, problems and file filter', () => {
    expect(modal).toMatch(/onlineOrdersTemplateNotice/);
    expect(modal).toMatch(/templateProblemOf/);
    expect(modal).toMatch(/ONLINE_ORDERS_IMPORT_ACCEPT/);
    expect(modal).toMatch(/downloadImportTemplate\(companyId\)/);
  });
});

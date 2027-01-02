// @vitest-environment jsdom
/**
 * The shared Modal body is the one scroll area of a window. Content that adds its own gives the window
 * two scroll bars. The windows that open from a page are checked in e2e/flows/modal-one-scroll.spec.ts;
 * these need a live order or packing task, or have no button that opens them, so they are checked here.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { OmsOrderListItem } from '../api/oms';
import { PackageDetailsModal } from '../pages/tasks/pack/PackageDetailsModal';
import { OmsBulkCartonModal } from './oms/OmsBulkCartonModal';
import { OmsBulkExecutionPlanModal } from './oms/OmsBulkExecutionPlanModal';
import { ToastProvider } from './ToastProvider';

vi.mock('../api/warehouses', () => ({ WarehousesApi: { list: () => Promise.resolve([]) } }));
vi.mock('../api/locations', () => ({ LocationsApi: { listChildren: () => Promise.resolve({ items: [] }) } }));

afterEach(cleanup);

const noop = vi.fn();
const NO_CARTONS: never[] = [];
const NO_CATALOG: never[] = [];
const ORDERS = [{ id: 'o1', orderNumber: 'OMS-1', status: 'pending', outboundOrderId: 'out-1' }] as unknown as OmsOrderListItem[];

function openDialog(ui: ReactElement): HTMLElement {
  render(<ToastProvider>{ui}</ToastProvider>);
  return screen.getByRole('dialog');
}

const verticalScrollAreas = (dialog: HTMLElement) => dialog.querySelectorAll('.overflow-y-auto, .overflow-auto');

describe('windows have one scroll area', () => {
  it('package details', () => {
    const pkg = { id: 'p1', label: 'Package 1', packageType: 'carton' as const, weightKg: '', lengthCm: '', widthCm: '', heightCm: '', status: 'open' as const, items: [] };
    const dialog = openDialog(
      <PackageDetailsModal
        open
        pkg={pkg}
        lineIds={[]}
        lines={[]}
        lineMeta={new Map()}
        packages={[pkg]}
        onClose={noop}
        onPatchPackage={noop}
        onAddLine={() => true}
        onRemoveLineFromPackage={noop}
        onFinalize={noop}
        onPrintLabel={noop}
      />,
    );
    expect(verticalScrollAreas(dialog)).toHaveLength(1);
  });

  it('bulk cartons, with Cancel and Save outside the scroll area', () => {
    const dialog = openDialog(
      <OmsBulkCartonModal
        open
        orderNumber="1"
        clientName="Client"
        customerName="Customer"
        providerCode=""
        carrierName=""
        cartons={NO_CARTONS}
        catalog={NO_CATALOG}
        onClose={noop}
        onSave={noop}
        isArabic={false}
      />,
    );
    const areas = verticalScrollAreas(dialog);
    expect(areas).toHaveLength(1);
    for (const name of ['Cancel', 'Save Packages']) {
      expect(areas[0].contains(screen.getByRole('button', { name }))).toBe(false);
    }
  });

  it('bulk process orders, with one title and its buttons outside the scroll area', () => {
    const dialog = openDialog(
      <QueryClientProvider client={new QueryClient()}>
        <OmsBulkExecutionPlanModal open selectedOrders={ORDERS} onClose={noop} onConfirm={noop} loading={false} />
      </QueryClientProvider>,
    );
    const areas = verticalScrollAreas(dialog);
    expect(areas).toHaveLength(1);
    expect(within(dialog).getAllByRole('heading', { name: 'Bulk Process Orders' })).toHaveLength(1);
    for (const name of ['Cancel', 'Process 1 Orders']) {
      expect(areas[0].contains(screen.getByRole('button', { name }))).toBe(false);
    }
  });
});

// @vitest-environment jsdom
/** M1-01 (D-127): the Out for delivery sub-filter, Record failed attempt (row action and modal) and the legacy badge. */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { OmsOrderListItem, OmsOrdersNavCounts } from '../../api/oms';
import { OmsApi } from '../../api/oms';
import { ToastProvider } from '../ToastProvider';
import { OmsOrdersStatusNav } from './OmsOrdersStatusNav';
import { OmsStageBadge } from './OmsStageBadge';
import { RecordFailedAttemptModal } from './RecordFailedAttemptModal';
import { useOmsOrderRowActions } from './useOmsOrderRowActions';

vi.mock('../../auth/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'super_admin' } }),
}));

// jsdom has no ResizeObserver; the row-actions dropdown uses one.
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const counts: OmsOrdersNavCounts = {
  total: 40,
  byStatus: { shipped: 12, out_for_delivery_failed_attempt: 5, delivered: 20 },
  stages: { picking: 0, packing: 0, shipping_details: 0, shipping_confirmation: 0 },
};

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={qc}>
        <ToastProvider>{ui}</ToastProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

function nav(over: Partial<Parameters<typeof OmsOrdersStatusNav>[0]> = {}) {
  const props = {
    isArabic: false,
    status: 'shipped',
    operationalStage: '',
    counts,
    onStatusChange: vi.fn(),
    onStageChange: vi.fn(),
    onFailedAttemptChange: vi.fn(),
    ...over,
  };
  render(<OmsOrdersStatusNav {...props} />);
  return props;
}

describe('M1-01 A2 Out for delivery sub-filters', () => {
  it('M1-01 there is no Failed delivery tab', () => {
    nav({ status: '' });
    expect(screen.queryByText(/failed delivery/i)).toBeNull();
    expect(screen.getByRole('button', { name: /Out for delivery/i })).toBeInTheDocument();
  });

  it('M1-01 sub-filters show only under Out for delivery', () => {
    nav({ status: 'delivered' });
    expect(screen.queryByText('With a failed attempt')).toBeNull();
    cleanup();
    nav({ status: 'shipped' });
    expect(screen.getByText('All out for delivery')).toBeInTheDocument();
    expect(screen.getByText('With a failed attempt')).toBeInTheDocument();
  });

  it('M1-01 "With a failed attempt" count = byStatus.out_for_delivery_failed_attempt; All = the card count', () => {
    nav();
    expect(screen.getByRole('button', { name: /With a failed attempt/ })).toHaveTextContent('5');
    expect(screen.getByRole('button', { name: /All out for delivery/ })).toHaveTextContent('12');
  });

  it('P-012 it has a red icon and the danger tone; All out for delivery has neither', () => {
    nav();
    const failed = screen.getByRole('button', { name: /With a failed attempt/ });
    expect(failed).toHaveAttribute('data-tone', 'danger');
    expect(failed.querySelector('svg')).not.toBeNull();
    const all = screen.getByRole('button', { name: /All out for delivery/ });
    expect(all).not.toHaveAttribute('data-tone');
    expect(all.querySelector('svg')).toBeNull();
  });

  it('M1-01 selecting it asks for failedAttempt=true; All removes it', () => {
    const props = nav();
    expect(screen.getByRole('button', { name: /All out for delivery/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: /With a failed attempt/ }));
    expect(props.onFailedAttemptChange).toHaveBeenLastCalledWith(true);
    cleanup();
    const on = nav({ failedAttempt: true });
    expect(screen.getByRole('button', { name: /With a failed attempt/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: /All out for delivery/ }));
    expect(on.onFailedAttemptChange).toHaveBeenLastCalledWith(false);
  });

  it('M1-01 Arabic labels', () => {
    nav({ isArabic: true });
    expect(screen.getByText('الكل قيد التوصيل')).toBeInTheDocument();
    expect(screen.getByText('مع محاولة فاشلة')).toBeInTheDocument();
  });
});

const order = (status: string, extra: Partial<OmsOrderListItem> = {}) =>
  ({ id: `id-${status}`, orderNumber: `OMS-${status}`, status, ...extra }) as unknown as OmsOrderListItem;

function Harness({ row }: { row: OmsOrderListItem }) {
  const actions = useOmsOrderRowActions({ isArabic: false });
  return (
    <div>
      {actions.menu(row)}
      {actions.modals}
    </div>
  );
}

function openMenu() {
  fireEvent.click(screen.getByRole('button', { name: 'Open actions' }));
}

describe('M1-01 A6 row actions', () => {
  it.each(['out_for_delivery', 'shipped', 'failed_delivery'])(
    'M1-01 "Record failed attempt" is offered for %s and the old label is gone',
    (status) => {
      wrap(<Harness row={order(status)} />);
      openMenu();
      expect(screen.getByText('Record failed attempt')).toBeInTheDocument();
      expect(screen.queryByText(/^Failed Delivery$/i)).toBeNull();
      expect(screen.queryByText(/Mark failed delivery/i)).toBeNull();
    },
  );

  it.each(['ready_to_ship', 'delivered', 'returned', 'cancelled'])(
    'M1-01 "Record failed attempt" is hidden for %s',
    (status) => {
      wrap(<Harness row={order(status)} />);
      openMenu();
      expect(screen.queryByText('Record failed attempt')).toBeNull();
      expect(screen.queryByText(/failed delivery/i)).toBeNull();
    },
  );

  it('M1-01 the row action opens the modal; Confirm sends the trimmed comment and toasts', async () => {
    const call = vi.spyOn(OmsApi, 'recordFailedAttempt').mockResolvedValue({} as never);
    wrap(<Harness row={order('out_for_delivery')} />);
    openMenu();
    fireEvent.click(screen.getByText('Record failed attempt'));
    fireEvent.change(screen.getByTestId('record-failed-attempt-comment'), { target: { value: '  no answer  ' } });
    fireEvent.click(screen.getByTestId('record-failed-attempt-confirm'));
    await waitFor(() => expect(call).toHaveBeenCalledWith('id-out_for_delivery', '  no answer  '));
    await waitFor(() => expect(screen.getByText('Failed attempt recorded')).toBeInTheDocument());
  });
});

describe('M1-01 R Return Pending Receipt starts from Out for delivery', () => {
  it.each(['out_for_delivery', 'shipped', 'failed_delivery'])(
    'M1-01 R1 "Return Pending Receipt" is offered for %s, after Mark as Delivered and Record failed attempt',
    (status) => {
      wrap(<Harness row={order(status)} />);
      openMenu();
      const labels = ['Mark as Delivered', 'Record failed attempt', 'Return Pending Receipt'];
      for (const label of labels) expect(screen.getByText(label)).toBeInTheDocument();
      const text = document.body.textContent ?? '';
      expect(labels.map((l) => text.indexOf(l))).toEqual([...labels.map((l) => text.indexOf(l))].sort((x, y) => x - y));
    },
  );

  it.each(['ready_to_ship', 'delivered', 'returned', 'cancelled'])(
    'M1-01 R1 "Return Pending Receipt" is hidden for %s',
    (status) => {
      wrap(<Harness row={order(status)} />);
      openMenu();
      expect(screen.queryByText('Return Pending Receipt')).toBeNull();
    },
  );

  it('M1-01 R1 Arabic label', () => {
    function Ar() {
      const actions = useOmsOrderRowActions({ isArabic: true });
      return <div>{actions.menu(order('out_for_delivery'))}</div>;
    }
    wrap(<Ar />);
    fireEvent.click(screen.getByRole('button', { name: /actions|إجراءات/i }));
    expect(screen.getByText('مرتجع بانتظار الاستلام')).toBeInTheDocument();
  });

  it('M1-01 R2 clicking it calls OmsApi.returned with the row id and toasts', async () => {
    const call = vi.spyOn(OmsApi, 'returned').mockResolvedValue({} as never);
    wrap(<Harness row={order('out_for_delivery')} />);
    openMenu();
    fireEvent.click(screen.getByText('Return Pending Receipt'));
    await waitFor(() => expect(call).toHaveBeenCalledWith('id-out_for_delivery'));
    await waitFor(() => expect(screen.getByText('Return pending receipt created.')).toBeInTheDocument());
  });
});

describe('M1-01 A7 the modal', () => {
  it('M1-01 the comment box is limited to 500 characters and is optional', () => {
    const onConfirm = vi.fn();
    render(<RecordFailedAttemptModal open count={1} onConfirm={onConfirm} onClose={() => undefined} />);
    expect(screen.getByTestId('record-failed-attempt-comment')).toHaveAttribute('maxlength', '500');
    fireEvent.click(screen.getByTestId('record-failed-attempt-confirm'));
    expect(onConfirm).toHaveBeenCalledWith('');
    expect(screen.getByText(/staff only/i)).toBeInTheDocument();
  });

  it('M1-01 the bulk wording names the number of orders; Arabic title', () => {
    render(<RecordFailedAttemptModal open count={3} onConfirm={() => undefined} onClose={() => undefined} isArabic />);
    expect(screen.getByText('تسجيل محاولة فاشلة')).toBeInTheDocument();
    expect(screen.getByText(/3/)).toBeInTheDocument();
  });
});

describe('M1-01 A8 stage badge', () => {
  it.each(['shipped', 'failed_delivery', 'out_for_delivery'])('M1-01 legacy %s renders the Out for Delivery stage', (status) => {
    render(<OmsStageBadge order={order(status)} />);
    expect(screen.getByText('Out for Delivery')).toBeInTheDocument();
    expect(screen.queryByText(/failed/i)).toBeNull();
  });
});

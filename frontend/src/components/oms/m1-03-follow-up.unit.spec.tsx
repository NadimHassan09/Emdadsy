// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OmsApi, markFollowedUpBody } from '../../api/oms';
import { ToastProvider } from '../ToastProvider';
import { OmsFollowUpPanel } from './OmsFollowUpPanel';
import { OmsStatusBadge } from './OmsStatusBadge';

/** M1-03 (D-128, D-135): the "needs follow-up" mark and "Mark followed up". The status never changes. */
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  );

describe('M1-03 "Needs follow-up" badge', () => {
  it('M1-03 shows the badge beside the status, in English and Arabic', () => {
    render(<OmsStatusBadge status="out_for_delivery" needsFollowUp />);
    expect(screen.getByTestId('needs-follow-up')).toHaveTextContent('Needs follow-up');
    expect(screen.getByText(/out for delivery/i)).toBeInTheDocument();
    cleanup();
    render(<OmsStatusBadge status="out_for_delivery" needsFollowUp isArabic />);
    expect(screen.getByTestId('needs-follow-up')).toHaveTextContent('يحتاج متابعة');
  });

  it('M1-03 no badge when the order is not flagged', () => {
    render(<OmsStatusBadge status="out_for_delivery" />);
    expect(screen.queryByTestId('needs-follow-up')).toBeNull();
  });
});

describe('M1-03 "Mark followed up"', () => {
  it('M1-03 the request body carries a trimmed note, or nothing', () => {
    expect(markFollowedUpBody('  Called, delivering tomorrow  ')).toEqual({ note: 'Called, delivering tomorrow' });
    expect(markFollowedUpBody('   ')).toEqual({});
    expect(markFollowedUpBody(undefined)).toEqual({});
    expect(markFollowedUpBody('x'.repeat(600)).note).toHaveLength(500);
  });

  it('M1-03 the panel explains the flag and posts "Mark followed up" with the note', async () => {
    const spy = vi.spyOn(OmsApi, 'markFollowedUp').mockResolvedValue({} as never);
    const onDone = vi.fn();
    wrap(
      <OmsFollowUpPanel
        orderId="o1"
        flag={{ flaggedAt: '2026-12-06T10:00:00.000Z', failureCount: 3, threshold: 3 }}
        canAct
        onDone={onDone}
      />,
    );
    expect(screen.getByTestId('follow-up-panel')).toHaveTextContent('3 contact failures');
    expect(screen.getByTestId('follow-up-panel')).toHaveTextContent(/status was not changed/i);
    fireEvent.click(screen.getByTestId('mark-followed-up'));
    fireEvent.change(screen.getByTestId('mark-followed-up-note'), { target: { value: 'Called the customer' } });
    fireEvent.click(screen.getByTestId('mark-followed-up-confirm'));
    await waitFor(() => expect(spy).toHaveBeenCalledWith('o1', 'Called the customer'));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it('M1-03 nothing is shown without a flag; a read-only role sees the flag but no button', () => {
    wrap(<OmsFollowUpPanel orderId="o1" flag={null} canAct onDone={() => undefined} />);
    expect(screen.queryByTestId('follow-up-panel')).toBeNull();
    cleanup();
    wrap(
      <OmsFollowUpPanel
        orderId="o1"
        flag={{ flaggedAt: '2026-12-06T10:00:00.000Z', failureCount: 3, threshold: 3 }}
        canAct={false}
        onDone={() => undefined}
      />,
    );
    expect(screen.getByTestId('follow-up-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('mark-followed-up')).toBeNull();
  });
});

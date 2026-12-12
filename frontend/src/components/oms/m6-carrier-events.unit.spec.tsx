// @vitest-environment jsdom
/** Milestone 6: carrier events on the admin order page (FIN-0199, FIN-0200, FIN-0209). */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OmsApi, type OmsCarrierEvent, type OmsCarrierEvents } from '../../api/oms';
import { canSwitchCarrierUpdates, classificationLabel } from '../../lib/carrier-events';
import { ToastProvider } from '../ToastProvider';
import { OmsCarrierEventsPanel } from './OmsCarrierEventsPanel';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const baseEvent: OmsCarrierEvent = {
  id: 'e-1',
  at: '2026-11-02T09:00:00.000Z',
  receivedAt: '2026-11-02T09:00:01.000Z',
  providerCode: 'SENA_EXPRESS',
  carrierStatus: 'shipment_lost',
  description: null,
  normalizedStatus: 'unknown',
  classification: 'ambiguous',
  classificationReason: 'outcome_unclear',
  classificationText: 'The carrier reported an unclear outcome (for example lost or damaged).',
  recordStatus: 'processed',
  missedWhileStopped: false,
  needsReview: true,
  reviewedAt: null,
  reviewedBy: null,
  source: 'webhook',
};

function data(partial: Partial<OmsCarrierEvents> = {}, updates: Partial<OmsCarrierEvents['updates']> = {}): OmsCarrierEvents {
  return {
    orderId: 'o-1',
    orderNumber: 'OMS-1',
    openFlags: 1,
    events: [baseEvent],
    ...partial,
    updates: {
      enabled: true,
      disabledAt: null,
      disabledBy: null,
      disabledByName: null,
      reason: null,
      automatic: false,
      canSwitch: true,
      reenableBlockedReason: null,
      missedCount: 0,
      ...updates,
    },
  };
}

function renderPanel(d: OmsCarrierEvents, opts: { expand?: boolean } = { expand: true }) {
  vi.spyOn(OmsApi, 'carrierEvents').mockResolvedValue(d);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <OmsCarrierEventsPanel orderId="o-1" />
      </ToastProvider>
    </QueryClientProvider>,
  );
  // Owner 2026-12-12: the event list starts collapsed; open it to check the rows.
  if (opts.expand) fireEvent.click(screen.getByTestId('carrier-events-toggle'));
}

describe('Milestone 6 admin carrier events', () => {
  it('FIN-0199 each event shows its classification; an ambiguous one is flagged with a banner', async () => {
    renderPanel(
      data({
        openFlags: 1,
        events: [
          baseEvent,
          { ...baseEvent, id: 'e-2', carrierStatus: 'picked_up', classification: 'post_handover', needsReview: false, classificationText: null },
        ],
      }),
    );
    const rows = await screen.findAllByTestId('carrier-event-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveAttribute('data-classification', 'ambiguous');
    expect(rows[0]).toHaveTextContent('Unclear');
    expect(rows[0]).toHaveTextContent('Needs a decision');
    expect(rows[1]).toHaveTextContent('With the carrier');
    expect(screen.getByTestId('carrier-flags-banner')).toHaveTextContent('1 carrier event(s) need a decision');
    expect(classificationLabel('pre_handover')).toBe('Before handover');
  });

  it('FIN-0209 "Stop carrier updates" needs a reason and "Are you sure?", then sends the reason', async () => {
    const set = vi.spyOn(OmsApi, 'setCarrierUpdates').mockResolvedValue({ ok: true, enabled: false, changed: true });
    renderPanel(data());
    fireEvent.click(await screen.findByTestId('carrier-updates-toggle'));
    const next = screen.getByTestId('carrier-updates-continue');
    expect(next).toBeDisabled();
    fireEvent.change(screen.getByTestId('carrier-updates-reason'), { target: { value: 'ab' } });
    expect(next).toBeDisabled();
    fireEvent.change(screen.getByTestId('carrier-updates-reason'), { target: { value: ' carrier sends wrong statuses ' } });
    fireEvent.click(next);
    expect(screen.getByText(/Are you sure\? Carrier updates will stop/)).toBeInTheDocument();
    expect(set).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('carrier-updates-confirm'));
    await waitFor(() => expect(set).toHaveBeenCalledWith('o-1', false, 'carrier sends wrong statuses'));
  });

  it('FIN-0209 stopped updates show who stopped them, events missed meanwhile, and a COD block on restarting', async () => {
    renderPanel(
      data(
        {
          openFlags: 0,
          events: [{ ...baseEvent, needsReview: false, classification: 'post_handover', missedWhileStopped: true, recordStatus: 'ignored_updates_disabled' }],
        },
        {
          enabled: false,
          automatic: true,
          reason: 'The COD became Available, so carrier updates stopped (D-023).',
          reenableBlockedReason: 'The COD is available, so carrier updates stay stopped (D-023).',
        },
      ),
    );
    expect(await screen.findByTestId('carrier-updates-stopped')).toHaveTextContent('stopped automatically');
    expect(screen.getByTestId('carrier-updates-blocked')).toHaveTextContent('The COD is available');
    expect(screen.getByTestId('carrier-updates-toggle')).toBeDisabled();
    expect(screen.getByTestId('carrier-event-outcome')).toHaveTextContent('Received while carrier updates were stopped. Not applied.');
  });

  it('FIN-0200 an event on a cancelled order says it was recorded only', async () => {
    renderPanel(data({ openFlags: 0, events: [{ ...baseEvent, needsReview: false, recordStatus: 'recorded_order_cancelled', classification: 'post_handover' }] }));
    expect(await screen.findByTestId('carrier-event-outcome')).toHaveTextContent('The order is cancelled. Recorded only.');
  });

  it('FIN-0209 only super_admin and wh_manager get the switch and the review button', async () => {
    expect(canSwitchCarrierUpdates('super_admin')).toBe(true);
    expect(canSwitchCarrierUpdates('wh_manager')).toBe(true);
    for (const role of ['finance', 'wh_operator', 'viewer', 'inventory_controller', undefined]) {
      expect(canSwitchCarrierUpdates(role)).toBe(false);
    }
    renderPanel(data({}, { canSwitch: false }));
    await screen.findAllByTestId('carrier-event-row');
    expect(screen.queryByTestId('carrier-updates-toggle')).toBeNull();
    expect(screen.queryByTestId('carrier-event-review')).toBeNull();
  });

  it('Owner 2026-12-12 the event list starts collapsed, the warnings stay visible, and the toggle shows and hides it', async () => {
    renderPanel(data({ openFlags: 1 }), { expand: false });
    const toggle = screen.getByTestId('carrier-events-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(await screen.findByTestId('carrier-flags-banner')).toBeInTheDocument();
    await waitFor(() => expect(toggle).toHaveTextContent('Show (1)'));
    expect(screen.queryByTestId('carrier-event-row')).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findAllByTestId('carrier-event-row')).toHaveLength(1);
    fireEvent.click(toggle);
    expect(screen.queryByTestId('carrier-event-row')).toBeNull();
  });

  it('FIN-0199 the admin order page shows the carrier events panel', () => {
    const src = readFileSync(resolve(__dirname, '../../pages/OmsOrderDetailPage.tsx'), 'utf8');
    expect(src).toMatch(/<OmsCarrierEventsPanel orderId=\{order\.id\}/);
  });
});

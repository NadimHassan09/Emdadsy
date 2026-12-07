/**
 * Owner report (2026-12-07): carrier tracking lines on the order timeline showed a person ("· Yasmin")
 * every 20 minutes. The backend saves carrier and automatic entries with the order's creator as
 * createdBy (the column cannot be empty), and the timeline printed that name. Display only: carrier lines
 * now say "Carrier (Babel Express)", automatic switches "System"; staff actions keep the person.
 */
import { describe, expect, it } from 'vitest';

import { timelineActorLabel } from './timeline-actor';

const creator = { fullName: 'Order Creator' };

describe('timeline actor label', () => {
  it.each([
    ['carrier.tracking.in_transit', { providerCode: 'BABEL_EXPRESS' }, 'Carrier (Babel Express)'],
    ['carrier.tracking.delivered', { providerCode: 'SILA_SY' }, 'Carrier (Sila)'],
    ['carrier.order_delivered', { providerCode: 'FATIH_CARGO' }, 'Carrier (Fatih Cargo)'],
    ['carrier.return_stage_updated', {}, 'Carrier'],
    ['carrier.delivery_corrected', { providerCode: 'SENA_EXPRESS' }, 'Carrier (SENA Express)'],
    ['carrier.tracking.unknown', { providerCode: 'DELIVERY_JOUD' }, 'Carrier (Delivery Joud)'],
    ['carrier.tracking.in_transit', { providerCode: 'NEW_CARRIER' }, 'Carrier (NEW_CARRIER)'],
  ])('%s is credited to the carrier', (eventType, payload, label) => {
    expect(timelineActorLabel({ eventType, payload, creator })).toBe(label);
  });

  it('an automatic stop of carrier updates is the system', () => {
    expect(timelineActorLabel({ eventType: 'carrier.updates_disabled', payload: { automatic: true }, creator })).toBe('System');
  });

  it.each(['carrier.updates_disabled', 'carrier.updates_enabled', 'carrier.event_reviewed'])(
    'a staff action (%s) keeps the person',
    (eventType) => {
      expect(timelineActorLabel({ eventType, payload: { automatic: false }, creator })).toBe('Order Creator');
    },
  );

  it('other events keep the person, or nothing when there is none', () => {
    expect(timelineActorLabel({ eventType: 'oms.approved', payload: {}, creator })).toBe('Order Creator');
    expect(timelineActorLabel({ eventType: 'oms.approved', payload: null, creator: null })).toBeNull();
  });

  it('both order timelines use the helper', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    for (const f of ['src/components/oms/OmsOrderTrackingPanel.tsx', 'src/components/outbound/OutboundOmsPanel.tsx']) {
      const src = readFileSync(resolve(process.cwd(), f), 'utf8');
      expect(src).toContain('timelineActorLabel(');
      expect(src).not.toContain('ev.creator.fullName');
    }
  });
});

/**
 * Settlement rules (pure). Test ids match the approved test list (F, G, H, B).
 * Amounts are strings with 2 decimals; all client money is USD.
 */
import { feature } from '../../test-support/feature';

const RULES = 'modules/settlements/settlement-rules';
const rules = () => feature<any>(RULES);

const CUTOVER = new Date('2026-12-01T00:00:00Z');
const AFTER = new Date('2026-12-05T10:00:00Z');
const BEFORE = new Date('2026-11-20T10:00:00Z');

function oms(over: Record<string, unknown> = {}) {
  return {
    status: 'delivered',
    paymentMethod: 'COD',
    codStatus: 'available',
    hasCodRecord: true,
    cancelledFromStatus: null,
    dispatchedAt: AFTER,
    createdAt: AFTER,
    activeSettlementId: null,
    settledInSettlementId: null,
    ...over,
  };
}

describe('F: which OMS orders a new settlement takes', () => {
  const classify = (o: Record<string, unknown>) => rules().classifyOmsOrder(o, { cutoverAt: CUTOVER });

  it('F1 delivered with COD available is included on the COD basis', () => {
    expect(classify(oms())).toMatchObject({ decision: 'include', basis: 'cod', preCutover: false });
  });

  it('F2 delivered with COD still pending is excluded', () => {
    expect(classify(oms({ codStatus: 'pending' }))).toMatchObject({ decision: 'exclude' });
  });

  it.each(['out_for_delivery', 'failed_delivery', 'shipped', 'return_pending_receipt', 'ready_to_ship', 'processing'])(
    'F3 unfinished status %s is excluded',
    (status) => {
      expect(classify(oms({ status, codStatus: null, hasCodRecord: false }))).toMatchObject({ decision: 'exclude' });
    },
  );

  it('F4 returned (received back) is included on the returned basis', () => {
    expect(classify(oms({ status: 'returned', codStatus: 'returned' }))).toMatchObject({
      decision: 'include',
      basis: 'returned',
    });
    expect(classify(oms({ status: 'returned', codStatus: null, hasCodRecord: false }))).toMatchObject({
      decision: 'include',
      basis: 'returned',
    });
  });

  it('F5 delivered prepaid order is included for fees only', () => {
    expect(classify(oms({ paymentMethod: 'PREPAID', codStatus: null, hasCodRecord: false }))).toMatchObject({
      decision: 'include',
      basis: 'prepaid',
    });
  });

  it('F6 an order already in a settled settlement is excluded', () => {
    expect(classify(oms({ settledInSettlementId: 'S-1' }))).toMatchObject({ decision: 'exclude' });
  });

  it('F7 an order held by another active settlement is excluded', () => {
    expect(classify(oms({ activeSettlementId: 'S-2' }))).toMatchObject({ decision: 'exclude' });
  });

  it('F11 an order dispatched before the cutover is COD-only', () => {
    expect(classify(oms({ dispatchedAt: BEFORE, createdAt: BEFORE }))).toMatchObject({
      decision: 'include',
      preCutover: true,
    });
  });

  it('F13 cancelled after dispatch needs attention instead of a guess', () => {
    expect(classify(oms({ status: 'cancelled', cancelledFromStatus: 'out_for_delivery', codStatus: null }))).toMatchObject({
      decision: 'attention',
    });
  });

  it('F13 delivered COD order without a COD record needs attention', () => {
    expect(classify(oms({ codStatus: null, hasCodRecord: false }))).toMatchObject({ decision: 'attention' });
  });

  it('F13 cancelled order still holding a pending COD needs attention', () => {
    expect(classify(oms({ status: 'cancelled', codStatus: 'pending' }))).toMatchObject({ decision: 'attention' });
  });

  it('F13 COD paid out after the cutover but outside any settlement needs attention', () => {
    expect(classify(oms({ codStatus: 'paid_out' }))).toMatchObject({ decision: 'attention' });
  });

  it('F6 COD paid out before the cutover counts as settled outside the system', () => {
    expect(classify(oms({ codStatus: 'paid_out', dispatchedAt: BEFORE, createdAt: BEFORE }))).toMatchObject({ decision: 'exclude' });
  });

  it('F11 a returned order from before the cutover has nothing to settle', () => {
    expect(classify(oms({ status: 'returned', codStatus: 'returned', dispatchedAt: BEFORE, createdAt: BEFORE }))).toMatchObject({ decision: 'exclude' });
  });
});

describe('F8/F9: inbound and standalone outbound', () => {
  it('F8 completed inbound is included, unfinished inbound excluded', () => {
    const r = rules();
    expect(r.classifyInboundOrder({ status: 'completed', activeSettlementId: null, settledInSettlementId: null })).toMatchObject({ decision: 'include' });
    for (const status of ['in_progress', 'partially_received', 'confirmed', 'cancelled', 'draft']) {
      expect(r.classifyInboundOrder({ status, activeSettlementId: null, settledInSettlementId: null })).toMatchObject({ decision: 'exclude' });
    }
  });

  it('F9 dispatched standalone outbound is included; outbound belonging to an OMS order never is', () => {
    const r = rules();
    for (const status of ['shipped', 'out_for_delivery', 'delivered', 'externally_fulfilled', 'returned']) {
      expect(r.classifyStandaloneOutbound({ status, linkedOmsOrderId: null, activeSettlementId: null, settledInSettlementId: null })).toMatchObject({ decision: 'include' });
    }
    expect(r.classifyStandaloneOutbound({ status: 'delivered', linkedOmsOrderId: 'oms-1', activeSettlementId: null, settledInSettlementId: null })).toMatchObject({ decision: 'exclude' });
    expect(r.classifyStandaloneOutbound({ status: 'picking', linkedOmsOrderId: null, activeSettlementId: null, settledInSettlementId: null })).toMatchObject({ decision: 'exclude' });
  });
});

describe('Line amounts', () => {
  const line = (over: Record<string, unknown>) =>
    rules().computeOmsLineAmounts({
      basis: 'cod',
      preCutover: false,
      cod: '10.00',
      codFeePercent: '10',
      omsFee: '1.00',
      shippingFee: '3.00',
      ...over,
    });

  it('F1 COD order: COD, COD fee, fulfillment, shipping and net', () => {
    expect(line({})).toMatchObject({ cod: '10.00', codFee: '1.00', fulfillmentFee: '1.00', shippingFee: '3.00', net: '5.00' });
  });

  it('F4 returned order: COD 0, COD fee 0, fees still charged', () => {
    expect(line({ basis: 'returned' })).toMatchObject({ cod: '0.00', codFee: '0.00', fulfillmentFee: '1.00', shippingFee: '3.00', net: '-4.00' });
  });

  it('F5 prepaid order: fees only', () => {
    expect(line({ basis: 'prepaid', cod: '0.00' })).toMatchObject({ cod: '0.00', codFee: '0.00', net: '-4.00' });
  });

  it('F11 pre-cutover order: COD only, fees 0 with a note', () => {
    const l = line({ preCutover: true });
    expect(l).toMatchObject({ cod: '10.00', codFee: '0.00', fulfillmentFee: '0.00', shippingFee: '0.00', net: '10.00' });
    expect(l.notes).toContain('pre_cutover_fees_in_legacy_invoices');
  });

  it('F12 missing Imdad shipping fee is flagged, never treated as 0', () => {
    const l = line({ shippingFee: null });
    expect(l.flags).toContain('missing_shipping_fee');
    expect(l.shippingFee).toBeNull();
  });

  it('F16 COD fee rounds per order to cents (1.5% of 33.33 = 0.50)', () => {
    expect(line({ cod: '33.33', codFeePercent: '1.5' })).toMatchObject({ codFee: '0.50' });
  });
});

describe('Totals', () => {
  it('F14 owner example: 10 orders x $10, fees $1 + $3 + 10% gives COD 100, fees 50, net 50', () => {
    const r = rules();
    const lines = Array.from({ length: 10 }, () => ({
      kind: 'oms',
      ...r.computeOmsLineAmounts({ basis: 'cod', preCutover: false, cod: '10.00', codFeePercent: '10', omsFee: '1.00', shippingFee: '3.00' }),
    }));
    expect(r.summarize(lines)).toMatchObject({
      totalCod: '100.00',
      totalCodFees: '10.00',
      omsFees: '10.00',
      shippingFees: '30.00',
      totalFees: '50.00',
      net: '50.00',
    });
  });

  it('F15 mix of 2 delivered and 1 returned order', () => {
    const r = rules();
    const base = { preCutover: false, cod: '20.00', codFeePercent: '1', omsFee: '1.00', shippingFee: '3.00' };
    const lines = [
      { kind: 'oms', ...r.computeOmsLineAmounts({ ...base, basis: 'cod' }) },
      { kind: 'oms', ...r.computeOmsLineAmounts({ ...base, basis: 'cod' }) },
      { kind: 'oms', ...r.computeOmsLineAmounts({ ...base, basis: 'returned' }) },
    ];
    // COD 40; COD fees 0.40; OMS 3; shipping 9 -> fees 12.40; net 27.60
    expect(r.summarize(lines)).toMatchObject({ totalCod: '40.00', totalCodFees: '0.40', totalFees: '12.40', net: '27.60' });
  });

  it('F16 totals equal the sum of the rounded lines', () => {
    const r = rules();
    const lines = ['10.01', '10.01', '10.01'].map((cod) => ({
      kind: 'oms',
      ...r.computeOmsLineAmounts({ basis: 'cod', preCutover: false, cod, codFeePercent: '1.5', omsFee: '0.00', shippingFee: '0.00' }),
    }));
    // each COD fee = 0.15 (0.15015 rounded) -> 0.45 total, not 0.45045 rounded once
    expect(r.summarize(lines)).toMatchObject({ totalCodFees: '0.45' });
  });

  it('inbound, outbound, subscription, custom and carry-forward lines land in their own totals', () => {
    const r = rules();
    const s = r.summarize([
      { kind: 'inbound', fulfillmentFee: '2.00', net: '-2.00' },
      { kind: 'outbound', fulfillmentFee: '1.50', net: '-1.50' },
      { kind: 'subscription', amount: '-30.00', net: '-30.00' },
      { kind: 'custom', amount: '-5.00', net: '-5.00' },
      { kind: 'carry_forward', amount: '-50.00', net: '-50.00' },
    ]);
    expect(s).toMatchObject({ inboundFees: '2.00', outboundFees: '1.50', subscriptionFees: '30.00', net: '-88.50' });
  });

  it('B9 a $0 subscription produces no subscription line', () => {
    expect(rules().subscriptionLineFor({ fixedSubscriptionFee: '0.00' })).toBeNull();
  });

  it('B10 reserved volume alone never produces a charge', () => {
    expect(rules().subscriptionLineFor({ fixedSubscriptionFee: '0.00', reservedVolume: '25.0000' })).toBeNull();
  });
});

describe('H: corrections after a settlement', () => {
  const prev = { cod: '100.00', codFee: '1.00', fulfillmentFee: '1.00', shippingFee: '3.00', net: '95.00' };

  it('H1 a late return gives -COD and -COD fee, fees unchanged', () => {
    const now = { cod: '0.00', codFee: '0.00', fulfillmentFee: '1.00', shippingFee: '3.00', net: '-4.00' };
    expect(rules().correctionFor(prev, now)).toMatchObject({ cod: '-100.00', codFee: '-1.00', fulfillmentFee: '0.00', shippingFee: '0.00', net: '-99.00' });
  });

  it('H2 a partial return corrects only the returned value', () => {
    const now = { cod: '60.00', codFee: '0.60', fulfillmentFee: '1.00', shippingFee: '3.00', net: '55.40' };
    expect(rules().correctionFor(prev, now)).toMatchObject({ cod: '-40.00', codFee: '-0.40', net: '-39.60' });
  });

  it('H4 a shipping-fee change gives the difference only', () => {
    const now = { ...prev, shippingFee: '4.00', net: '94.00' };
    expect(rules().correctionFor(prev, now)).toMatchObject({ cod: '0.00', shippingFee: '1.00', net: '-1.00' });
  });

  it('H6 nothing changed means no correction', () => {
    expect(rules().correctionFor(prev, { ...prev })).toBeNull();
  });
});

describe('G15/G16: negative net handling', () => {
  it('G15 a negative net needs a choice', () => {
    const r = rules();
    expect(() => r.resolveNegativeHandling('-50.00', undefined)).toThrow(/negative/i);
  });

  it('G15 collected and carry_forward are the only choices', () => {
    const r = rules();
    expect(r.resolveNegativeHandling('-50.00', 'collected')).toBe('collected');
    expect(r.resolveNegativeHandling('-50.00', 'carry_forward')).toBe('carry_forward');
    expect(() => r.resolveNegativeHandling('-50.00', 'both')).toThrow(/negative/i);
  });

  it('G16 a positive or zero net takes no negative handling', () => {
    const r = rules();
    expect(r.resolveNegativeHandling('10.00', undefined)).toBe('none');
    expect(() => r.resolveNegativeHandling('10.00', 'carry_forward')).toThrow(/negative/i);
  });
});

describe('I2: shipping margin status (admin only)', () => {
  it('carrier cost above the Imdad fee is a loss', () => {
    expect(rules().shippingMarginStatus({ imdadFeeUsd: '3.00', carrierCostUsd: '3.50' })).toMatchObject({ status: 'loss', margin: '-0.50' });
  });
  it('missing carrier cost is unknown, never profit', () => {
    expect(rules().shippingMarginStatus({ imdadFeeUsd: '3.00', carrierCostUsd: null })).toMatchObject({ status: 'missing', margin: null });
  });
  it('carrier cost below the Imdad fee is ok', () => {
    expect(rules().shippingMarginStatus({ imdadFeeUsd: '3.00', carrierCostUsd: '2.00' })).toMatchObject({ status: 'ok', margin: '1.00' });
  });
});

describe('G5/F12: what blocks issuing', () => {
  it('missing fees or unreviewed changes block issuing', () => {
    const r = rules();
    expect(r.issueBlockers([{ flags: ['missing_shipping_fee'] }])).toContain('missing_shipping_fee');
    expect(r.issueBlockers([{ flags: ['changed_since_draft'] }])).toContain('changed_since_draft');
    expect(r.issueBlockers([{ flags: [] }])).toEqual([]);
  });
});

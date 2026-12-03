// @vitest-environment jsdom
/** Milestone 8: the redesigned plan form (FIN-0066), plan required at creation (FIN-0061), retired pages (FIN-0065). */
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  describeRule,
  emptyPlanForm,
  planFormFromPlan,
  planPayload,
  planPricesChanged,
  validatePlanForm,
  type PlanForm,
} from '../../lib/billing-plan-form';
import { editLinkForMissingValue, missingValueReason } from '../../lib/missing-values';
import { PlanFields } from './PlanFields';

afterEach(cleanup);

const src = (rel: string) => readFileSync(resolve(__dirname, '../..', rel), 'utf8');

function filled(): PlanForm {
  const f = emptyPlanForm();
  f.fixedSubscriptionFee = '10';
  f.codFeePercent = '10';
  for (const type of ['inbound', 'outbound', 'oms'] as const) {
    f.rules[type] = {
      baseWeightKg: '5',
      baseUnits: '3',
      basePrice: '2',
      weightStepKg: '5',
      weightStepPrice: '1',
      unitStep: '3',
      unitStepPrice: '1',
    };
  }
  return f;
}

describe('Milestone 8 admin billing plan', () => {
  it('FIN-0066 one form: subscription, cycle, COD % and the seven fields of each order type, no volume fee', () => {
    render(<PlanFields value={emptyPlanForm()} errors={{}} onChange={() => undefined} />);
    expect(screen.getByLabelText(/Subscription per cycle/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Cycle length/)).toBeInTheDocument();
    expect(screen.getByLabelText(/COD fee/)).toBeInTheDocument();
    for (const type of ['inbound', 'outbound', 'oms']) {
      expect(screen.getByTestId(`plan-rule-${type}`).querySelectorAll('input')).toHaveLength(7);
    }
    expect(screen.queryByText(/volume/i)).toBeNull();
  });

  it('FIN-0066 every field is validated before saving, like the API', () => {
    const f = filled();
    expect(validatePlanForm(f)).toEqual({});
    f.cycleLengthDays = '0';
    f.codFeePercent = '101';
    f.fixedSubscriptionFee = '-1';
    f.rules.inbound.baseUnits = '1.5';
    f.rules.outbound.weightStepKg = '0';
    f.rules.oms.basePrice = '1.234';
    const e = validatePlanForm(f);
    expect(Object.keys(e).sort()).toEqual(
      ['codFeePercent', 'cycleLengthDays', 'fixedSubscriptionFee', 'rules.inbound.baseUnits', 'rules.oms.basePrice', 'rules.outbound.weightStepKg'].sort(),
    );
    expect(e['rules.outbound.weightStepKg']).toMatch(/needs a weight step above 0/);
  });

  it('FIN-0066 a field error is shown under its field and typing updates the value', () => {
    let latest = emptyPlanForm();
    render(
      <PlanFields
        value={latest}
        errors={{ 'rules.oms.basePrice': 'OMS base price must be a number from 0.' }}
        onChange={(n) => {
          latest = n;
        }}
      />,
    );
    expect(screen.getByText('OMS base price must be a number from 0.')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('plan-rule-oms').querySelector('input[name="plan.rules.oms.basePrice"]')!, {
      target: { value: '4' },
    });
    expect(latest.rules.oms.basePrice).toBe('4');
  });

  it('FIN-0066 the form round-trips the API plan and detects a price change', () => {
    const api = { cycleLengthDays: 30, fixedSubscriptionFee: '10.00', codFeePercent: '10', rules: { oms: { basePrice: '2.00', baseUnits: 3 } } };
    const form = planFormFromPlan(api);
    expect(planPayload(form)).toMatchObject({ cycleLengthDays: 30, fixedSubscriptionFee: 10, codFeePercent: 10, rules: { oms: { basePrice: 2, baseUnits: 3 } } });
    const edited = { ...form, fixedSubscriptionFee: '12' };
    expect(planPricesChanged(form, form)).toBe(false);
    expect(planPricesChanged(form, edited)).toBe(true);
    expect(describeRule({ basePrice: 2, baseWeightKg: 5, baseUnits: 3, weightStepKg: 5, weightStepPrice: 1, unitStep: 3, unitStepPrice: 1 })).toBe(
      '$2.00 up to 5 kg / 3 units, +$1.00 per started 5 kg, +$1.00 per started 3 units',
    );
  });

  it('FIN-0061 the New company form includes the plan and sends it with the company', () => {
    const page = src('pages/ClientsPage.tsx');
    expect(page).toMatch(/<PlanFields/);
    expect(page).toMatch(/plan: planPayload\(planForm\)/);
    expect(page).toMatch(/validatePlanForm\(planForm\)/);
  });

  it('FIN-0065 the templates page and the separate New plan page are retired', () => {
    const router = src('router.tsx');
    expect(router).not.toMatch(/BillingPlanTemplatesPage|BillingPlanCreatePage/);
    expect(router).toMatch(/path: 'billing\/templates', element: <Navigate to="\/billing\/plans"/);
    expect(router).toMatch(/path: 'billing\/plans\/new', element: <Navigate to="\/clients\?create=1"/);
    expect(src('pages/billing/BillingPlansPage.tsx')).not.toMatch(/Create plan template|\/billing\/templates/);
  });

  it('FIN-0068 a price change is confirmed after the settlement warning', () => {
    const page = src('pages/billing/BillingPlanEditPage.tsx');
    expect(page).toMatch(/planPricesChanged\(original, form\)/);
    expect(page).toMatch(/PLAN_CHANGE_WARNING_EN/);
    expect(page).toMatch(/Change plan and request settlement/);
  });

  it('FIN-0062 a plan without order fee rates in Needs attention links to its plan edit page', () => {
    const row = { status: 'open' as const, entityType: 'billing_plan', entityId: 'plan-1', field: 'fee_rules', companyId: 'co-1' };
    expect(editLinkForMissingValue(row)).toBe('/billing/plans/co-1/edit');
    expect(editLinkForMissingValue({ ...row, status: 'resolved' })).toBeNull();
    expect(missingValueReason({ field: 'fee_rules', reason: 'no_m8_rates' }, false)).toBe('The plan needs its Milestone 8 order fee rates');
  });

  it('FIN-0129 the plans list shows subscription, OMS order fee and COD fee per client', () => {
    const page = src('pages/billing/BillingPlansPage.tsx');
    for (const header of ["header: 'Subscription'", "header: 'OMS order fee'", "header: 'COD fee'"]) expect(page).toContain(header);
    expect(page).not.toContain("header: 'Reserved volume'");
  });
});

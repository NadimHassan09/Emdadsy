import { buildCodRecordWhere, COD_PAGE_VISIBLE_WHERE, withCodPageVisibility } from './cod-list-filter.util';

describe('D-140 COD page shows only COD of orders that are Delivered now', () => {
  it('requires the order to be Delivered and leaves Returned and Invalid COD out', () => {
    expect(COD_PAGE_VISIBLE_WHERE).toEqual({
      omsOrder: { status: 'delivered' },
      status: { notIn: ['returned', 'invalidated'] },
      // D-159: a prepaid order has no COD to show, unless it was already paid in a settlement.
      OR: [
        { status: { in: ['paid_out', 'settled'] } },
        { omsOrder: { OR: [{ paymentMethod: null }, { paymentMethod: { not: 'PREPAID' } }] } },
      ],
    });
  });

  it('keeps every filter the user chose and adds the rule on top', () => {
    const filters = buildCodRecordWhere({ companyId: 'c1', status: 'pending', search: 'OMS-1' });
    expect(withCodPageVisibility(filters)).toEqual({ ...filters, AND: [COD_PAGE_VISIBLE_WHERE] });
    expect(withCodPageVisibility(filters).companyId).toBe('c1');
  });

  it('a Returned filter can never match a visible record', () => {
    const where = withCodPageVisibility(buildCodRecordWhere({ status: 'returned' }));
    const [rule] = where.AND as [{ status: { notIn: string[] } }];
    expect(rule.status.notIn).toContain(where.status);
  });
});

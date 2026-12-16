import { buildCodRecordWhere, COD_PAGE_VISIBLE_WHERE, withCodPageVisibility } from './cod-list-filter.util';

describe('D-140 COD page shows only COD of orders that are Delivered now', () => {
  it('requires the order to be Delivered and leaves Returned and Invalid COD out', () => {
    expect(COD_PAGE_VISIBLE_WHERE).toEqual({
      omsOrder: { status: 'delivered' },
      status: { notIn: ['returned', 'invalidated'] },
    });
  });

  it('keeps every filter the user chose and adds the rule on top', () => {
    const filters = buildCodRecordWhere({ companyId: 'c1', status: 'pending', search: 'OMS-1' });
    expect(withCodPageVisibility(filters)).toEqual({ AND: [filters, COD_PAGE_VISIBLE_WHERE] });
  });

  it('a Returned filter can never match a visible record', () => {
    const where = withCodPageVisibility(buildCodRecordWhere({ status: 'returned' }));
    const [user, rule] = where.AND as [{ status: string }, { status: { notIn: string[] } }];
    expect(rule.status.notIn).toContain(user.status);
  });
});

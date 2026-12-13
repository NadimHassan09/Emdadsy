import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { ListClientOmsOrdersQueryDto } from './dto/list-client-oms-orders-query.dto';

/**
 * Owner 2026-12-13: the client portal's order filters get the admin's "Date type" (creation date or
 * closing date) for From / To. The admin list already filters by `dateMode`; the client list passes its
 * query through to the same list, but its query DTO refused the field (whitelist + forbidNonWhitelisted).
 */
const errorsOf = (q: Record<string, unknown>) =>
  validateSync(plainToInstance(ListClientOmsOrdersQueryDto, q), { whitelist: true, forbidNonWhitelisted: true }).map(
    (e) => e.property,
  );

describe('Client orders list — date type', () => {
  it('accepts created and closed with a date range', () => {
    expect(errorsOf({ dateMode: 'created', createdFrom: '2026-12-01', createdTo: '2026-12-13' })).toEqual([]);
    expect(errorsOf({ dateMode: 'closed', createdFrom: '2026-12-01' })).toEqual([]);
  });

  it('an empty value is the same as none (creation date)', () => {
    expect(errorsOf({ dateMode: '' })).toEqual([]);
  });

  it('refuses any other value', () => {
    expect(errorsOf({ dateMode: 'updated' })).toEqual(['dateMode']);
  });
});

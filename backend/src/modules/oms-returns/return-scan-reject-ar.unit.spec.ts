/**
 * Owner 2026-12-16: the return scan's red result showed the raw status key and an English line:
 * "لا يمكن إرجاع هذا الطلب لأن حالته الحالية (waiting_for_confirmation) غير مؤهلة للإرجاع. Order is
 * still in progress". Staff read Arabic; the message must name the status the way the admin pages do
 * and say what to do, with no internal key and no English.
 */
import { OmsOrderStatus } from '@prisma/client';

import { omsStatusLabelAr, returnScanRejectMessageAr } from './return-scan-reject-ar';

const ALL = Object.values(OmsOrderStatus);

describe('Return scan — Arabic reject message', () => {
  it('RA1: no status ever shows its internal key or any English word', () => {
    for (const s of ALL) {
      const msg = returnScanRejectMessageAr(s);
      expect(msg).not.toContain(s);
      expect(msg).not.toMatch(/[A-Za-z]/);
    }
  });

  it('RA2: names the status the way the admin pages do', () => {
    expect(returnScanRejectMessageAr(OmsOrderStatus.waiting_for_confirmation)).toContain('بانتظار التأكيد');
    expect(returnScanRejectMessageAr(OmsOrderStatus.processing)).toContain('قيد المعالجة');
    expect(returnScanRejectMessageAr(OmsOrderStatus.ready_to_ship)).toContain('جاهز للشحن');
    expect(omsStatusLabelAr(OmsOrderStatus.picking)).toBe('قيد المعالجة'); // legacy step → its bucket
    expect(omsStatusLabelAr(OmsOrderStatus.rejected)).toBe('ملغي');
  });

  it('RA3: says what to do — a return is received only once the order has left for delivery', () => {
    expect(returnScanRejectMessageAr(OmsOrderStatus.processing)).toMatch(/خروج الطلب للتسليم/);
  });

  it('RA4: cancelled and already-returned orders get their own plain sentence', () => {
    expect(returnScanRejectMessageAr(OmsOrderStatus.cancelled)).toMatch(/ملغي/);
    expect(returnScanRejectMessageAr(OmsOrderStatus.returned)).toMatch(/مستلم بالكامل/);
  });
});

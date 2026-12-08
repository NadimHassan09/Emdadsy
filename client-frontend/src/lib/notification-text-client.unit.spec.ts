import { describe, expect, it } from 'vitest';

import { notificationText } from '../../../shared/design-system-next/lib/notification-text';

describe('client notifications follow the screen language (owner 2026-12-08)', () => {
  const stored = {
    type: 'settlement_issued',
    title: 'Settlement STL-2026-0004 issued',
    body: 'Settlement STL-2026-0004 is ready to review: nothing is owed.',
  };

  it('Arabic screen', () => {
    expect(notificationText(stored, true)).toEqual({
      title: 'صدرت التسوية STL-2026-0004',
      body: 'التسوية STL-2026-0004 جاهزة للمراجعة: لا توجد مبالغ مستحقة.',
    });
  });

  it('English screen', () => {
    expect(notificationText(stored, false)).toEqual({ title: stored.title, body: stored.body });
  });
});

import { describe, expect, it } from 'vitest';

import {
  formatAleppoDateTime,
  formatCurrentAleppoTime,
  formatScheduleTime,
  parseScheduleTime,
  resolveActiveExecutionProduct,
  resolveReconciliationUiState,
  validateNewCycleCountForm,
  validateScheduleForm,
} from './m1-04-cycle-count-helpers';
import { adminNotificationHref } from '../modules/notifications/notification-links';
import { notificationHref } from '../services/notificationsService';

describe('M1-04 Cycle Count frontend helpers', () => {
  it('auto-advances execution view to the next product with pending locations once the selected product finishes', () => {
    const products = [
      {
        productId: 'p1',
        pendingCount: 0,
        locations: [{ lineId: 'l1', status: 'counted' as const }],
      },
      {
        productId: 'p2',
        pendingCount: 1,
        locations: [{ lineId: 'l2', status: 'pending' as const }],
      },
    ];

    // User had p1 selected, just finished its last line -> must advance to p2!
    const next = resolveActiveExecutionProduct(products, 'p1');
    expect(next?.productId).toBe('p2');

    // When all products are finished, keep the explicitly selected product visible for review
    const allDone = [
      { productId: 'p1', pendingCount: 0, locations: [{ lineId: 'l1', status: 'counted' as const }] },
      { productId: 'p2', pendingCount: 0, locations: [{ lineId: 'l2', status: 'counted' as const }] },
    ];
    expect(resolveActiveExecutionProduct(allDone, 'p1')?.productId).toBe('p1');
  });

  it('computes accurate reconciliation button states for pending_review counts', () => {
    // Unreviewed variance -> cannot build, post, or complete
    expect(
      resolveReconciliationUiState('pending_review', [{ status: 'pending_review', stockAdjustment: null }]),
    ).toEqual({
      pendingReviewCount: 1,
      approvedUnlinkedCount: 0,
      approvedLinkedDraftCount: 0,
      canBuildReconciliation: false,
      canPostReconciliation: false,
      canComplete: false,
    });

    // Approved unlinked variance -> can build only
    expect(
      resolveReconciliationUiState('pending_review', [{ status: 'approved', stockAdjustment: null }]),
    ).toEqual({
      pendingReviewCount: 0,
      approvedUnlinkedCount: 1,
      approvedLinkedDraftCount: 0,
      canBuildReconciliation: true,
      canPostReconciliation: false,
      canComplete: false,
    });

    // Draft reconciliation exists -> can post only
    expect(
      resolveReconciliationUiState('pending_review', [
        { status: 'approved', stockAdjustment: { id: 'adj-1', status: 'draft' } },
      ]),
    ).toEqual({
      pendingReviewCount: 0,
      approvedUnlinkedCount: 0,
      approvedLinkedDraftCount: 1,
      canBuildReconciliation: false,
      canPostReconciliation: true,
      canComplete: false,
    });

    // All posted or rejected (or 0 variances) -> can complete directly
    expect(
      resolveReconciliationUiState('pending_review', [
        { status: 'posted', stockAdjustment: { id: 'adj-1', status: 'approved' } },
        { status: 'rejected', stockAdjustment: null },
      ]),
    ).toEqual({
      pendingReviewCount: 0,
      approvedUnlinkedCount: 0,
      approvedLinkedDraftCount: 0,
      canBuildReconciliation: false,
      canPostReconciliation: false,
      canComplete: true,
    });

    expect(resolveReconciliationUiState('pending_review', []).canComplete).toBe(true);
  });

  it('validates new cycle count form inputs', () => {
    expect(validateNewCycleCountForm({ companyId: '', warehouseId: 'wh-1' })).toBe('missing_company');
    expect(validateNewCycleCountForm({ companyId: 'c-1', warehouseId: '' })).toBe('missing_warehouse');
    expect(validateNewCycleCountForm({ companyId: 'c-1', warehouseId: 'wh-1' })).toBeNull();
  });

  it('parses, formats, and validates flexible schedule interval & HH:MM time', () => {
    expect(formatScheduleTime(16, 0)).toBe('16:00');
    expect(formatScheduleTime(9, 5)).toBe('09:05');
    expect(parseScheduleTime('16:00')).toEqual({ runHour: 16, runMinute: 0 });
    expect(parseScheduleTime('bad')).toBeNull();

    expect(validateScheduleForm({ companyId: 'c-1', warehouseId: 'wh-1', intervalDays: 3, time: '16:00' })).toBeNull();
    expect(validateScheduleForm({ companyId: 'c-1', warehouseId: 'wh-1', intervalDays: 0, time: '16:00' })).toBe('invalid_interval');
    expect(validateScheduleForm({ companyId: 'c-1', warehouseId: 'wh-1', intervalDays: 400, time: '16:00' })).toBe('invalid_interval');
    expect(validateScheduleForm({ companyId: 'c-1', warehouseId: 'wh-1', intervalDays: 3, time: '25:99' })).toBe('invalid_time');
  });

  it('formats timestamps and wall clock in Aleppo time (UTC+3)', () => {
    // 2026-12-03T20:04:00.000Z => 2026-12-03 23:04 in Aleppo (UTC+3)
    expect(formatAleppoDateTime('2026-12-03T20:04:00.000Z')).toBe('2026-12-03 23:04');
    expect(formatAleppoDateTime(null)).toBe('—');
    expect(formatCurrentAleppoTime(new Date('2026-12-03T20:04:05.000Z'))).toBe('23:04:05');
  });

  it('deep-links cycle_count notifications in both topbar and notifications page', () => {
    const notif = {
      id: 'n-1',
      type: 'cycle_count_assigned',
      title: 'Cycle count task assigned',
      body: 'Body',
      referenceType: 'cycle_count',
      referenceId: 'cc-42',
      isRead: false,
      readAt: null,
      createdAt: '2026-12-03T20:00:00.000Z',
    };
    expect(notificationHref(notif)).toBe('/cycle-count/cc-42');
    expect(adminNotificationHref(notif)).toBe('/cycle-count/cc-42');
  });
});

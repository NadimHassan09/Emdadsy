/**
 * Owner 2026-12-12: pages must show every change without a manual refresh.
 * Shared helpers for the query client and the live-update listener.
 */
import type { QueryClient, QueryKey } from '@tanstack/react-query';

import { ADMIN_MODULE_QUERY_KEYS } from './module-query-map';
import { ADMIN_ALWAYS_ACTIVE, resolveAdminActiveModule, type AdminAppModuleId } from './module-route-map';

let liveConnected = false;

/** The live channel (socket) is connected: it announces every saved change within ~0.2 s. */
export function setLiveConnected(value: boolean): void {
  liveConnected = value;
}

export function isLiveConnected(): boolean {
  return liveConnected;
}

/** Marks the module's data changed; queries on screen refetch now, the rest when next opened. */
export function refreshModule(qc: QueryClient, moduleId: AdminAppModuleId): void {
  for (const key of ADMIN_MODULE_QUERY_KEYS[moduleId] ?? []) {
    void qc.invalidateQueries({ queryKey: key as QueryKey });
  }
}

/** Refreshes the module of the current page (and the always-on ones). */
export function refreshCurrentPage(qc: QueryClient, pathname: string): void {
  const active = resolveAdminActiveModule(pathname);
  if (active) refreshModule(qc, active);
  for (const m of ADMIN_ALWAYS_ACTIVE) if (m !== 'session') refreshModule(qc, m);
}

/**
 * Module Registry — data only (Architecture 2.2 §11).
 * Domain services must never hard-code module lists; they publish(mutationId).
 */
import type { AppModuleId } from './app-modules';

export type ModuleRegistryRow = {
  /** Client Domain modules (tenant-scoped). Empty = no client emit. */
  client: AppModuleId[];
  /** Admin Domain modules (global). Empty = no admin emit. */
  admin: AppModuleId[];
};

/** Mutation id → affected modules per sync domain. */
export const MODULE_REGISTRY: Record<string, ModuleRegistryRow> = {
  InboundCreated: {
    client: ['inbound', 'inventory', 'dashboard'],
    admin: ['inbound', 'inventory', 'dashboard'],
  },
  InboundUpdated: {
    client: ['inbound', 'dashboard'],
    admin: ['inbound', 'inventory', 'tasks', 'dashboard'],
  },
  OutboundCreated: {
    client: ['outbound', 'inventory', 'dashboard'],
    admin: ['outbound', 'inventory', 'dashboard'],
  },
  OutboundUpdated: {
    client: ['outbound', 'dashboard'],
    admin: ['outbound', 'inventory', 'tasks', 'dashboard'],
  },
  OmsOrderEvent: {
    client: ['oms', 'outbound', 'dashboard', 'cod', 'finance'],
    admin: ['oms', 'outbound', 'dashboard', 'cod', 'finance'],
  },
  OmsReturnEvent: {
    client: ['returns', 'oms', 'dashboard'],
    admin: ['returns', 'oms', 'dashboard'],
  },
  InventoryChanged: {
    client: ['inventory', 'products', 'dashboard'],
    admin: ['inventory', 'dashboard'],
  },
  TaskUpdated: {
    client: [],
    admin: ['tasks', 'dashboard', 'inbound', 'outbound'],
  },
  ProductCreated: {
    client: ['products', 'dashboard'],
    admin: ['products', 'dashboard'],
  },
  ProductUpdated: {
    client: ['products', 'dashboard'],
    admin: ['products', 'dashboard'],
  },
  ProductArchived: {
    client: ['products', 'dashboard'],
    admin: ['products', 'dashboard'],
  },
  ProductDeleted: {
    client: ['products', 'dashboard'],
    admin: ['products', 'dashboard'],
  },
  UserCreated: {
    client: ['users'],
    admin: ['users', 'dashboard'],
  },
  UserUpdated: {
    client: ['users', 'session'],
    admin: ['users'],
  },
  UserDeleted: {
    client: ['users', 'session'],
    admin: ['users'],
  },
  WarehouseCreated: {
    client: [],
    admin: ['warehouses', 'locations', 'dashboard'],
  },
  WarehouseUpdated: {
    client: [],
    admin: ['warehouses', 'locations'],
  },
  LocationCreated: {
    client: [],
    admin: ['locations', 'inventory', 'dashboard'],
  },
  LocationUpdated: {
    client: [],
    admin: ['locations', 'inventory'],
  },
  LocationArchived: {
    client: [],
    admin: ['locations', 'inventory'],
  },
  ReturnCreated: {
    client: ['returns', 'dashboard'],
    admin: ['returns', 'dashboard'],
  },
  ReturnUpdated: {
    client: ['returns', 'dashboard'],
    admin: ['returns', 'dashboard'],
  },
  ReturnConfirmed: {
    client: ['returns', 'inventory', 'dashboard'],
    admin: ['returns', 'inventory', 'dashboard'],
  },
  ReturnCompleted: {
    client: ['returns', 'inventory', 'dashboard'],
    admin: ['returns', 'inventory', 'dashboard'],
  },
  CycleCountCreated: {
    client: [],
    admin: ['cycle_count', 'dashboard'],
  },
  CycleCountUpdated: {
    client: [],
    admin: ['cycle_count', 'tasks', 'dashboard'],
  },
  CycleCountCompleted: {
    client: [],
    admin: ['cycle_count', 'inventory', 'adjustments', 'dashboard'],
  },
  AdjustmentCreated: {
    client: [],
    admin: ['adjustments', 'dashboard'],
  },
  AdjustmentApproved: {
    client: ['inventory', 'dashboard'],
    admin: ['adjustments', 'inventory', 'dashboard'],
  },
  TransferCreated: {
    client: [],
    admin: ['transfers', 'dashboard'],
  },
  TransferCompleted: {
    client: ['inventory', 'dashboard'],
    admin: ['transfers', 'inventory', 'dashboard'],
  },
  AuditLogCreated: {
    client: [],
    admin: ['audit'],
  },
  NotificationCreated: {
    client: ['notifications'],
    admin: ['notifications'],
  },
  NotificationRead: {
    client: ['notifications'],
    admin: ['notifications'],
  },
  NotificationDeleted: {
    client: ['notifications'],
    admin: ['notifications'],
  },
  CompanyLifecycle: {
    client: ['clients', 'billing', 'session', 'dashboard'],
    admin: ['clients', 'billing', 'dashboard'],
  },
  BillingRestriction: {
    client: ['billing', 'session', 'dashboard'],
    admin: ['billing', 'clients', 'dashboard'],
  },
  CodUpdated: {
    client: ['cod', 'oms', 'dashboard', 'finance'],
    admin: ['cod', 'oms', 'dashboard', 'finance'],
  },
  /** Owner 2026-12-12: settlements, payouts, carrier-cost payments and finance settings. */
  FinanceChanged: {
    client: ['finance', 'cod', 'dashboard'],
    admin: ['finance', 'cod', 'dashboard'],
  },
  DocumentGenerated: {
    client: ['documents'],
    admin: ['documents'],
  },
  DocumentSlotOverride: {
    client: [],
    admin: ['documents'],
  },
  FinalContractChanged: {
    client: ['documents'],
    admin: ['documents'],
  },
  FormSubmitted: {
    client: [],
    admin: ['forms'],
  },
  InvoiceUpdated: {
    client: ['billing', 'dashboard'],
    admin: ['billing', 'dashboard'],
  },
  PlanUpdated: {
    client: ['billing', 'dashboard'],
    admin: ['billing', 'dashboard'],
  },
  BackupJobProgress: {
    client: [],
    admin: ['backups'],
  },
  PresenceOnline: {
    client: [],
    admin: ['presence'],
  },
  PresenceOffline: {
    client: [],
    admin: ['presence'],
  },
  SessionChanged: {
    client: ['session'],
    admin: ['session'],
  },
  /** Dashboard fan-out from scheduler — admin only */
  DashboardUpdated: {
    client: ['dashboard'],
    admin: ['dashboard'],
  },
};

export function resolveRegistry(mutationId: string): ModuleRegistryRow {
  const row = MODULE_REGISTRY[mutationId];
  if (!row) {
    return { client: [], admin: [] };
  }
  return row;
}

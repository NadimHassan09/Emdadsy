import { api } from './client';

export type RateSource = 'manual' | 'cbs_bulletin' | 'api';
export type RateMode = 'manual' | 'api';

/** D-161: the global exchange rate, in new lira for one dollar. */
export type RateView = {
  newSypPerUsd: string;
  source: RateSource;
  /** The name of an own API. */
  sourceName: string | null;
  since: string;
  mode: RateMode;
  setBy: string | null;
};

export type RateHistoryRow = {
  id: string;
  newSypPerUsd: string;
  source: RateSource;
  sourceName: string | null;
  status: 'usable' | 'waiting_approval' | 'refused';
  bulletinDate: string | null;
  note: string | null;
  by: string | null;
  at: string;
  inUse: boolean;
};

export type RateApiView = {
  mode: RateMode;
  kind: 'central_bank' | 'custom';
  name: string | null;
  url: string | null;
  path: string | null;
  keyHeader: string | null;
  hasKey: boolean;
  oldLira: boolean;
  lastGoodAt: string | null;
  error: string | null;
  waiting: {
    id: string;
    newSypPerUsd: string;
    source: RateSource;
    sourceName: string | null;
    bulletinDate: string | null;
    at: string;
  } | null;
};

export type RateApiInput =
  | { kind: 'central_bank' }
  | { kind: 'custom'; name: string; url: string; path: string; keyHeader?: string; key?: string; oldLira: boolean };

export type OrderCurrency = 'USD' | 'SYP_NEW';

export type OrderCurrencyStatus = {
  currency: OrderCurrency;
  /** Below: super admins only. */
  switchedAt?: string | null;
  switchedBy?: string | null;
  checklist?: { rate: RateView | null; waitingRate: string | null; dollarOnlyCarriers: string[]; released: boolean };
};

export const MONEY_QK = {
  rate: ['money', 'rate'],
  history: ['money', 'rate', 'history'],
  api: ['money', 'rate', 'api'],
  orderCurrency: ['money', 'order-currency'],
} as const;

export const MoneyApi = {
  rate: () => api.get<{ rate: RateView | null }>('/money/rate').then((r) => r.data.rate),
  history: () => api.get<RateHistoryRow[]>('/money/rate/history').then((r) => r.data),
  saveRate: (body: { newSypPerUsd: string; confirmBigChange?: boolean }) => api.put<RateView>('/money/rate', body).then((r) => r.data),
  apiSettings: () => api.get<RateApiView>('/money/rate/api').then((r) => r.data),
  testApi: (body: RateApiInput) =>
    api.post<{ newSypPerUsd: string; date: string | null }>('/money/rate/api/test', body).then((r) => r.data),
  saveApi: (body: RateApiInput) => api.put<RateApiView>('/money/rate/api', body).then((r) => r.data),
  setMode: (body: { mode: RateMode; expectedRate?: string }) => api.put<RateApiView>('/money/rate/mode', body).then((r) => r.data),
  checkNow: () => api.post<{ result: 'off' | 'same' | 'changed' | 'waiting' | 'failed' }>('/money/rate/check-now').then((r) => r.data),
  decide: (id: string, answer: 'approve' | 'refuse') => api.post<RateApiView>(`/money/rate/${answer}/${id}`).then((r) => r.data),
  orderCurrency: () => api.get<OrderCurrencyStatus>('/money/order-currency').then((r) => r.data),
  switchOrderCurrency: (body: { to: OrderCurrency; typed: string; acceptWarnings: boolean }) =>
    api.post<OrderCurrencyStatus>('/money/order-currency', body).then((r) => r.data),
};

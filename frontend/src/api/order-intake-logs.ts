import { api } from './client';

export type OrderIntakeChannel = 'api' | 'client_form' | 'client_import' | 'admin_form' | 'admin_import';
export type OrderIntakeOutcome = 'created' | 'duplicate' | 'refused' | 'failed' | 'aborted';

export type OrderIntakeLogSummary = {
  id: string;
  receivedAt: string;
  durationMs: number | null;
  channel: OrderIntakeChannel;
  outcome: OrderIntakeOutcome;
  statusCode: number | null;
  companyId: string | null;
  companyName: string | null;
  actorId: string | null;
  actorRole: string | null;
  apiCredentialId: string | null;
  clientIp: string | null;
  requestId: string | null;
  omsOrderId: string | null;
  orderNumber: string | null;
  externalOrderId: string | null;
  recipientName: string | null;
  recipientPhone: string | null;
  codAmount: string | null;
  /** D-167: the currency the order arrived with, 'none', or null when it is not known (files, unreadable bodies). */
  currency?: string | null;
  errorMessage: string | null;
};

export type OrderIntakeChange = {
  path: string;
  received: unknown;
  processed: unknown;
  kind: 'changed' | 'removed' | 'added';
};

export type OrderIntakeTransport = {
  aborted?: boolean;
  clientClosedBeforeResponse?: boolean;
  lengthMismatch?: { expected: number; received: number } | null;
  bodyParserError?: { type: string; message: string } | null;
  httpVersion?: string;
};

export type OrderIntakeLogDetail = OrderIntakeLogSummary & {
  method: string;
  path: string;
  userAgent: string | null;
  forwardedFor: string | null;
  proxyIp: string | null;
  requestHeaders: Record<string, string>;
  contentType: string | null;
  contentLengthHeader: number | null;
  bytesReceived: number | null;
  contentEncoding: string | null;
  rawBody: string | null;
  rawBodyTruncated: boolean;
  parsedBody: unknown;
  processedBody: unknown;
  changes: OrderIntakeChange[];
  file: { name: string; mime: string | null; size: number; sha256: string } | null;
  errorCode: string | null;
  errorFields: Record<string, string> | null;
  responseBody: string | null;
  transport: OrderIntakeTransport | null;
};

export type OrderIntakeLogListResult = { items: OrderIntakeLogSummary[]; nextCursor: string | null };

export type ListOrderIntakeLogsParams = {
  channel?: string;
  outcome?: string;
  companyId?: string;
  from?: string;
  to?: string;
  q?: string;
  cursor?: string;
  limit?: number;
};

function compact(params: ListOrderIntakeLogsParams): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    out[k] = v as string | number;
  }
  return out;
}

export function listOrderIntakeLogs(params: ListOrderIntakeLogsParams = {}): Promise<OrderIntakeLogListResult> {
  return api
    .get<OrderIntakeLogListResult>('/order-intake-logs', { params: compact({ limit: 50, ...params }) })
    .then((r) => r.data);
}

export function getOrderIntakeLog(id: string): Promise<OrderIntakeLogDetail> {
  return api.get<OrderIntakeLogDetail>(`/order-intake-logs/${id}`).then((r) => r.data);
}

/** Downloads the original uploaded Excel file of an import attempt. */
export async function downloadOrderIntakeFile(id: string, fallbackName = 'order-import.xlsx'): Promise<void> {
  const response = await api.get<Blob>(`/order-intake-logs/${id}/file`, { responseType: 'blob' });
  const disposition = response.headers['content-disposition'] as string | undefined;
  const match = disposition?.match(/filename="([^"]+)"/);
  const url = URL.createObjectURL(response.data);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = match?.[1] ?? fallbackName;
  anchor.click();
  URL.revokeObjectURL(url);
}

/**
 * In-memory ring buffer of the signed-in user's last failed API requests, sent with each assistant
 * message so it can explain what went wrong. It keeps ONLY: page path, API path (no query string),
 * HTTP status, a short error message and the time. Never a request or response body, header, token
 * or query string. Nothing is persisted; it is cleared on logout.
 */
export const MAX_RECENT_ERRORS = 20;
const MAX_MESSAGE_LENGTH = 300;

export interface RecentClientError {
  page: string;
  apiPath: string;
  status: number | null;
  message: string;
  at: string;
}

let buffer: RecentClientError[] = [];

/** Path only: drops the query string and fragment, and an absolute origin if present. */
export function stripToPath(url: string): string {
  let s = String(url ?? '');
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, '');
  const cut = s.search(/[?#]/);
  if (cut >= 0) s = s.slice(0, cut);
  return s || '/';
}

export function recordClientError(input: {
  apiUrl: string;
  status?: number | null;
  message?: string | null;
  now?: Date;
}): void {
  const page =
    typeof window !== 'undefined' && window.location ? stripToPath(window.location.pathname) : '/';
  const status = typeof input.status === 'number' && Number.isFinite(input.status) ? input.status : null;
  buffer.push({
    page,
    apiPath: stripToPath(input.apiUrl),
    status,
    message: String(input.message ?? 'Request failed').slice(0, MAX_MESSAGE_LENGTH),
    at: (input.now ?? new Date()).toISOString(),
  });
  if (buffer.length > MAX_RECENT_ERRORS) buffer = buffer.slice(-MAX_RECENT_ERRORS);
}

export function getRecentClientErrors(): RecentClientError[] {
  return buffer.map((e) => ({ ...e }));
}

export function clearRecentClientErrors(): void {
  buffer = [];
}

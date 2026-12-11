import { BadRequestException } from '@nestjs/common';

/**
 * Text safety for the AI assistant.
 * - `stripPersonalData` removes emails and phone-like numbers from any free text before it reaches the AI,
 *   the chat history or an error explanation. (Names cannot be found reliably, so free-text fields that may
 *   hold a customer's name are kept out of the reporting allowlist instead.)
 * - `sanitizeClientErrors` accepts only the small error record the browser may send. A request body is never
 *   accepted: an entry that carries one is refused, any other extra key is dropped.
 */

const DIGIT = '[0-9\\u0660-\\u0669\\u06F0-\\u06F9]';
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// 8+ digits, optionally split by single spaces, dots, dashes or brackets, not inside a longer token
// (so order numbers such as ORD-2026-000123 and UUIDs are left alone).
const PHONE_RE = new RegExp(`(?<![\\w-])(?:\\+|00)?${DIGIT}(?:[\\s().-]?${DIGIT}){6,}(?![\\w-])`, 'g');
const ISO_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/;

function digitCount(s: string): number {
  return (s.match(new RegExp(DIGIT, 'g')) ?? []).length;
}

export function stripPersonalData(text: string): string {
  return text
    .replace(EMAIL_RE, '[email removed]')
    .replace(PHONE_RE, (m) => {
      if (ISO_DATE_PREFIX_RE.test(m)) return m;
      return digitCount(m) >= 8 ? '[phone removed]' : m;
    });
}

/** Digits of every phone-like number in a text (used to know which numbers came from allowed data). */
export function phoneDigitsIn(text: string): string[] {
  return (text.match(PHONE_RE) ?? []).map(toAsciiDigits).filter((d) => d.length >= 8);
}

function toAsciiDigits(s: string): string {
  return s
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, '');
}

/**
 * For the assistant's own answer: like `stripPersonalData`, but a phone-like number that came from data
 * the user may see (a recipient phone or an AWB returned by a read tool, now or earlier in the chat) is
 * kept. Emails are always removed. Owner 2026-12-11: recipient phone numbers may be shown.
 */
export function stripPersonalDataExcept(text: string, allowedDigits: ReadonlySet<string>): string {
  return text
    .replace(EMAIL_RE, '[email removed]')
    .replace(PHONE_RE, (m) => {
      if (ISO_DATE_PREFIX_RE.test(m)) return m;
      if (allowedDigits.has(toAsciiDigits(m))) return m;
      return digitCount(m) >= 8 ? '[phone removed]' : m;
    });
}

export interface ClientErrorEntry {
  page: string;
  apiPath: string;
  status: number;
  message: string;
  time: string;
}

export const MAX_CLIENT_ERRORS = 20;

/** Keys that mean "a request (or response) body or its parts": the whole input is refused when one is present. */
const BODY_KEYS = new Set([
  'body',
  'requestbody',
  'request_body',
  'responsebody',
  'response_body',
  'data',
  'payload',
  'requestdata',
  'request',
  'response',
  'params',
  'query',
  'headers',
  'form',
  'formdata',
  'json',
]);

function pathOnly(raw: unknown, max: number): string {
  let v = typeof raw === 'string' ? raw.trim() : '';
  v = v.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+/i, ''); // drop the origin
  v = v.split(/[?#]/)[0];
  return stripPersonalData(v).slice(0, max);
}

export function sanitizeClientErrors(raw: unknown): ClientErrorEntry[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new BadRequestException('recentErrors must be a list.');
  }
  const last = raw.slice(-MAX_CLIENT_ERRORS);
  return last.map((item, i) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new BadRequestException(`recentErrors[${i}] must be an object.`);
    }
    const rec = item as Record<string, unknown>;
    for (const key of Object.keys(rec)) {
      if (BODY_KEYS.has(key.toLowerCase())) {
        throw new BadRequestException(
          'Request bodies are never accepted. Send only page, API path, HTTP status, error message and time.',
        );
      }
    }
    const apiPath = pathOnly(rec.apiPath, 200);
    if (!apiPath.startsWith('/')) {
      throw new BadRequestException(`recentErrors[${i}].apiPath must be an API path.`);
    }
    const status = Number(rec.status);
    if (!Number.isInteger(status) || status < 100 || status > 599) {
      throw new BadRequestException(`recentErrors[${i}].status must be an HTTP status.`);
    }
    const t = typeof rec.time === 'string' ? new Date(rec.time) : null;
    return {
      page: pathOnly(rec.page, 120),
      apiPath,
      status,
      message: stripPersonalData(typeof rec.message === 'string' ? rec.message.trim() : '').slice(0, 300),
      time: t && Number.isFinite(t.getTime()) ? t.toISOString() : '',
    };
  });
}

/** Plain-language class of an HTTP status, used by the "explain an error" tool (no AI needed for this part). */
export function classifyHttpStatus(status: number): { kind: string; meaning: string; likelyCause: 'user_or_data' | 'permission' | 'our_system' | 'carrier_or_server' } {
  if (status === 401) return { kind: 'signed_out', meaning: 'The session expired or the user is signed out.', likelyCause: 'user_or_data' };
  if (status === 403) return { kind: 'not_allowed', meaning: 'The role, company or money-hidden rule does not allow this.', likelyCause: 'permission' };
  if (status === 404) return { kind: 'not_found', meaning: 'The record does not exist or is outside the user\'s company or warehouse scope.', likelyCause: 'user_or_data' };
  if (status === 409) return { kind: 'state_conflict', meaning: 'The record is in a state that does not allow this step (already moved on, duplicate).', likelyCause: 'user_or_data' };
  if (status === 400 || status === 422) return { kind: 'validation', meaning: 'The request failed a validation or business rule; the message says which.', likelyCause: 'user_or_data' };
  if (status === 429) return { kind: 'rate_limited', meaning: 'Too many requests in a short time; wait and retry.', likelyCause: 'carrier_or_server' };
  if (status === 502 || status === 503 || status === 504) return { kind: 'dependency_down', meaning: 'A dependency (carrier, proxy, AI provider) did not answer in time.', likelyCause: 'carrier_or_server' };
  if (status >= 500) return { kind: 'server_error', meaning: 'An unexpected error inside our system.', likelyCause: 'our_system' };
  return { kind: 'other', meaning: 'Not a failure class the assistant knows.', likelyCause: 'user_or_data' };
}

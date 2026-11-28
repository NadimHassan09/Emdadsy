/**
 * UAT helpers. A UAT scenario is a *scripted business story*: it prints a numbered, human-readable step log
 * (visible in the list reporter and kept as `step` annotations in qa/reports) so the owner can read what happened
 * and sign off. Oracle for UAT = the people; the test only proves the story is technically possible and records facts.
 */
import { test } from '@playwright/test';
import { note, say, hit, data, type APIRequestContext } from '../security2/_kit';

export * from '../security2/_kit';

let n = 0;
/** One numbered business step: prints "STEP k. text" then runs the body inside test.step. */
export async function step<T>(text: string, fn: () => Promise<T>): Promise<T> {
  n += 1;
  say(`STEP ${n}. ${text}`);
  return test.step(text, fn);
}
export function startScenario(id: string, title: string, accept: string, from = '') {
  n = 0;
  note(`U: 13 ${id} — owner/client sign-off (oracle = people)`, accept, from ? [`source: ${from}`] : []);
  say(`SCENARIO ${id}: ${title}`);
  say(`ACCEPT IF: ${accept}`);
}
/** Prints the 6 sign-off questions of file 13 §2 so the run log can be pasted into the sign-off record. */
export function signoff(id: string, extra: string[] = []) {
  say(`SIGN-OFF ${id}: 1 understood every screen? 2 anything missing? 3 anything unexpected? 4 any number you do not trust? 5 would you let a real user do this today (Y/N + why)? 6 wording/colour/order to change?`);
  for (const e of extra) say(`MANUAL CHECK: ${e}`);
}
/** Record a business fact without asserting it (so the owner sees it in the log). */
export function fact(label: string, value: unknown) { say(`FACT ${label}: ${typeof value === 'string' ? value : JSON.stringify(value)}`.slice(0, 280)); }

export async function statusOfAdmin(api: APIRequestContext, token: string, id: string, companyId: string) {
  const d = data(await hit(api, 'GET', `oms/orders/${id}`, { token, companyId }));
  return String(d?.status ?? d?.order?.status ?? '?');
}
export async function statusOfClient(api: APIRequestContext, token: string, id: string) {
  const d = data(await hit(api, 'GET', `client/oms/orders/${id}`, { token }));
  return String(d?.status ?? d?.order?.status ?? '?');
}
export const humanMessage = (r: { json: any; text: string }) => String(r.json?.error?.message ?? r.json?.message ?? '').trim();

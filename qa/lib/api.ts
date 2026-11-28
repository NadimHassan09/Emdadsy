import { request as pwRequest, type APIRequestContext } from '@playwright/test';
import { API_URL, IGNORE_TLS, creds, type Role, assertStagingOnly } from './env';

export const ZERO_UUID = '00000000-0000-4000-8000-000000009999';

export async function newApi(): Promise<APIRequestContext> {
  assertStagingOnly();
  return pwRequest.newContext({ baseURL: API_URL + '/', ignoreHTTPSErrors: IGNORE_TLS });
}

export const isClientRole = (r: Role) => r.startsWith('CLIENT');

/** Login → access token. Returns null (caller marks BLOCKED) when creds are not provided. */
export async function login(api: APIRequestContext, role: Role): Promise<string | null> {
  const c = creds(role);
  if (!c) return null;
  const path = isClientRole(role) ? 'client/auth/login' : 'auth/login';
  for (let i = 0; i < 4; i++) {
    const res = await api.post(path, { data: { email: c.email, password: c.password } });
    const body = await res.json().catch(() => ({}));
    if (body?.success) return body.data.access_token as string;
    if (!JSON.stringify(body).includes('Too Many')) break;
    await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
  }
  throw new Error(`login failed for role ${role} (HTTP/body not shown to avoid leaking details)`);
}

export const auth = (token: string, companyId?: string) => ({
  Authorization: `Bearer ${token}`,
  ...(companyId ? { 'X-Company-Id': companyId } : {}),
});

/** API envelope helpers: {success,data,error}. */
export const unwrap = <T = any>(body: any): T => (body && 'data' in body ? body.data : body);
export const itemsOf = (d: any): any[] =>
  Array.isArray(d) ? d : Array.isArray(d?.items) ? d.items : Array.isArray(d?.data?.items) ? d.data.items : [];

export const fillPath = (p: string) => p.replace(/:\w+/g, ZERO_UUID);

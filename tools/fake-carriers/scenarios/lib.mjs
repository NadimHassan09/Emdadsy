// Small API client for the scenario scripts: the same endpoints the admin portal's buttons call.
export const API = process.env.EMDAD_API || 'http://127.0.0.1:28300/api';
export const FAKE = process.env.FAKE_CARRIERS || 'http://127.0.0.1:4010';
// Local demo seed account (backend/prisma/seed.ts), only on the throwaway stack.
const EMAIL = process.env.EMDAD_ADMIN_EMAIL || 'superadmin@emdad.example';
const PASSWORD = process.env.EMDAD_ADMIN_PASSWORD || 'demo123';

let token = null;
export let companyId = null;
export const setCompany = (id) => { companyId = id; };

export async function login() {
  const res = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }) });
  const j = await res.json();
  if (!res.ok) throw new Error(`login failed: ${res.status} ${JSON.stringify(j).slice(0, 200)}`);
  token = j.data.access_token;
}

export async function call(method, path, body, { allowFail = false, company = companyId } = {}) {
  if (!token) await login();
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(company ? { 'X-Company-Id': company } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
  if (!res.ok && !allowFail) throw new Error(`${method} ${path}: HTTP ${res.status} ${text.slice(0, 600)}`);
  const data = json && typeof json === 'object' && 'data' in json ? json.data : json;
  return allowFail ? { ok: res.ok, status: res.status, data, json } : data;
}

export async function fake(method, path, body) {
  const res = await fetch(`${FAKE}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return res.json();
}

export const today = () => new Date().toISOString().slice(0, 10);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const list = (x) => (Array.isArray(x) ? x : x?.items ?? x?.data ?? x?.rows ?? []);

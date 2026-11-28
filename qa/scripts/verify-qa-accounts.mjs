#!/usr/bin/env node
/**
 * Verify QA accounts can log in. Reads qa/.env.qa — prints ONLY ROLE ✔/✘ + HTTP status.
 * Never prints passwords or tokens.
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ENV_QA = resolve(__dirname, '../.env.qa');

function loadEnv(path) {
  const out = {};
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i < 0) continue;
    out[t.slice(0, i)] = t.slice(i + 1);
  }
  return out;
}

const env = loadEnv(ENV_QA);
const API = (env.QA_API_URL || 'http://127.0.0.1:3001/api').replace(/\/$/, '');

const roles = [
  ['SUPERADMIN', 'auth/login'],
  ['MANAGER', 'auth/login'],
  ['OPERATOR', 'auth/login'],
  ['ACCOUNTANT', 'auth/login'],
  ['CLIENTADMIN', 'client/auth/login'],
  ['CLIENTSTAFF', 'client/auth/login'],
  ['CLIENTB', 'client/auth/login'],
];

async function login(role, path) {
  const email = env[`QA_${role}_EMAIL`];
  const password = env[`QA_${role}_PASSWORD`];
  if (!email || !password) return { ok: false, status: 0, reason: 'missing env' };
  const res = await fetch(`${API}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  let bodyOk = false;
  try {
    const j = await res.json();
    const data = j?.data ?? j;
    bodyOk = !!(
      j?.success &&
      (data?.access_token || data?.accessToken || data?.token || data?.tokens?.access_token)
    );
  } catch {
    bodyOk = false;
  }
  return { ok: res.status === 200 && bodyOk, status: res.status };
}

for (const [role, path] of roles) {
  try {
    const r = await login(role, path);
    console.log(`${role} ${r.ok ? '✔' : '✘'} HTTP ${r.status}${r.reason ? ' ' + r.reason : ''}`);
  } catch (e) {
    console.log(`${role} ✘ HTTP 0 ${String(e.message).slice(0, 80)}`);
  }
}

#!/usr/bin/env node
/**
 * Load qa/.env.qa into process.env (never prints values) and exec the rest of argv.
 * Usage: node qa/scripts/run-with-qa-env.mjs node node_modules/@playwright/test/cli.js test ...
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(__dirname, '../.env.qa');
if (!existsSync(envPath)) {
  console.error('Missing qa/.env.qa — run create-qa-accounts.mjs first');
  process.exit(2);
}
for (const line of readFileSync(envPath, 'utf8').split('\n')) {
  const t = line.trim();
  if (!t || t.startsWith('#')) continue;
  const i = t.indexOf('=');
  if (i < 0) continue;
  const k = t.slice(0, i);
  const v = t.slice(i + 1);
  if (!(k in process.env)) process.env[k] = v;
}
// Never log values — only which required names are present
const need = [
  'QA_SUPERADMIN_EMAIL',
  'QA_SUPERADMIN_PASSWORD',
  'QA_OPERATOR_EMAIL',
  'QA_ACCOUNTANT_EMAIL',
  'QA_MANAGER_EMAIL',
  'QA_CLIENTADMIN_EMAIL',
  'QA_CLIENTSTAFF_EMAIL',
  'QA_CLIENTB_EMAIL',
  'QA_API_URL',
];
for (const k of need) {
  console.log(`${process.env[k] ? 'SET' : 'UNSET'} ${k}`);
}
const args = process.argv.slice(2);
if (!args.length) {
  console.error('No command');
  process.exit(2);
}
const r = spawnSync(args[0], args.slice(1), { stdio: 'inherit', env: process.env, shell: false });
process.exit(r.status ?? 1);

#!/usr/bin/env node
/**
 * Create QA test accounts on staging via Prisma + app PasswordService algorithm (bcrypt rounds=12).
 * Passwords are generated with CSPRNG and written ONLY to qa/.env.qa (never printed).
 *
 * Usage (from repo root): node qa/scripts/create-qa-accounts.mjs
 */
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { writeFileSync, chmodSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, '../..');
const BACKEND = resolve(REPO, 'backend');
const ENV_QA = resolve(REPO, 'qa/.env.qa');

// Load backend's Prisma client + bcrypt (uses backend/.env DATABASE_URL)
const require = createRequire(resolve(BACKEND, 'package.json'));
process.chdir(BACKEND);
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcrypt');
const { config: loadDotenv } = require('dotenv');
loadDotenv({ path: resolve(BACKEND, '.env') });

const prisma = new PrismaClient();
const BCRYPT_ROUNDS = 12; // matches PasswordService

function genPassword() {
  // ≥20 chars mixed from CSPRNG
  const raw = randomBytes(24).toString('base64url');
  // ensure mixed classes without logging
  return `Qa9!${raw}`;
}

async function hash(plain) {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

async function upsertSystemUser({ email, fullName, role, password }) {
  const passwordHash = await hash(password);
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    await prisma.user.update({
      where: { email },
      data: {
        fullName,
        role,
        passwordHash,
        companyId: null,
        status: 'active',
        tokenVersion: { increment: 1 },
      },
    });
    return { email, role, action: 'updated' };
  }
  await prisma.user.create({
    data: {
      email,
      fullName,
      role,
      passwordHash,
      companyId: null,
      status: 'active',
    },
  });
  return { email, role, action: 'created' };
}

async function upsertClientUser({ email, fullName, role, companyId, password }) {
  const passwordHash = await hash(password);
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    await prisma.user.update({
      where: { email },
      data: {
        fullName,
        role,
        passwordHash,
        companyId,
        status: 'active',
        tokenVersion: { increment: 1 },
      },
    });
    return { email, role, action: 'updated' };
  }
  await prisma.user.create({
    data: {
      email,
      fullName,
      role,
      passwordHash,
      companyId,
      status: 'active',
    },
  });
  return { email, role, action: 'created' };
}

async function ensureCompanyB() {
  const name = 'QA-Company-B';
  let c = await prisma.company.findFirst({ where: { name } });
  if (c) return c;
  c = await prisma.company.create({
    data: {
      name,
      contactEmail: 'qa-company-b@emdad-qa.test',
      contactPhone: '+963900000099',
      city: 'Damascus',
      country: 'SY',
      status: 'active',
    },
  });
  return c;
}

async function main() {
  // Safety: refuse production DB name
  const url = process.env.DATABASE_URL || '';
  // Prefer reading from backend .env via prisma which already connected — check via raw
  const dbRows = await prisma.$queryRawUnsafe('SELECT current_database() AS db');
  const dbName = dbRows[0]?.db;
  if (!dbName || dbName === 'wms_db' || !String(dbName).includes('staging')) {
    console.error('REFUSE: database is not staging:', dbName);
    process.exit(2);
  }
  console.log('DB_NAME=', dbName);

  const testCompany = await prisma.company.findFirst({
    where: { name: 'Test company' },
    select: { id: true, name: true },
  });
  if (!testCompany) {
    console.error('BLOCKED: Test company not found');
    process.exit(3);
  }
  console.log('TEST_COMPANY_ID=', testCompany.id);

  const stock = await prisma.currentStock.findFirst({
    where: { companyId: testCompany.id, quantityAvailable: { gt: 0 } },
    select: { productId: true },
    orderBy: { quantityAvailable: 'desc' },
  });
  const productId = stock?.productId || null;
  console.log('TEST_PRODUCT_ID=', productId || 'NONE');

  const companyB = await ensureCompanyB();
  console.log('QA_COMPANY_B_ID=', companyB.id);

  const accounts = {
    SUPERADMIN: {
      email: 'qa-superadmin@emdad-qa.test',
      fullName: 'QA Super Admin',
      role: 'super_admin',
      kind: 'system',
    },
    MANAGER: {
      email: 'qa-manager@emdad-qa.test',
      fullName: 'QA Manager',
      role: 'wh_manager',
      kind: 'system',
    },
    OPERATOR: {
      email: 'qa-operator@emdad-qa.test',
      fullName: 'QA Operator',
      role: 'wh_operator',
      kind: 'system',
    },
    ACCOUNTANT: {
      email: 'qa-accountant@emdad-qa.test',
      fullName: 'QA Accountant',
      role: 'finance',
      kind: 'system',
    },
    CLIENTADMIN: {
      email: 'qa-clientadmin@emdad-qa.test',
      fullName: 'QA Client Admin',
      role: 'client_admin',
      kind: 'client',
      companyId: testCompany.id,
    },
    CLIENTSTAFF: {
      email: 'qa-clientstaff@emdad-qa.test',
      fullName: 'QA Client Staff',
      role: 'client_staff',
      kind: 'client',
      companyId: testCompany.id,
    },
    CLIENTB: {
      email: 'qa-clientb@emdad-qa.test',
      fullName: 'QA Client B Admin',
      role: 'client_admin',
      kind: 'client',
      companyId: companyB.id,
    },
  };

  const passwords = {};
  const results = [];
  for (const [key, a] of Object.entries(accounts)) {
    passwords[key] = genPassword();
    try {
      let r;
      if (a.kind === 'system') {
        r = await upsertSystemUser({
          email: a.email,
          fullName: a.fullName,
          role: a.role,
          password: passwords[key],
        });
      } else {
        r = await upsertClientUser({
          email: a.email,
          fullName: a.fullName,
          role: a.role,
          companyId: a.companyId,
          password: passwords[key],
        });
      }
      results.push({ key, ...r, ok: true });
      console.log(`${key} ${r.action} ${a.email}`);
    } catch (e) {
      results.push({ key, email: a.email, ok: false, err: e.message });
      console.log(`${key} FAIL ${e.code || ''} ${String(e.message).slice(0, 120)}`);
    }
  }

  // Optional: provision Worker for operator (mirrors users.service create path)
  try {
    const op = await prisma.user.findUnique({ where: { email: accounts.OPERATOR.email } });
    if (op) {
      const wh = await prisma.warehouse.findFirst({ where: { status: 'active' }, select: { id: true } });
      const existingWorker = await prisma.worker.findFirst({ where: { userId: op.id } });
      if (!existingWorker && wh) {
        await prisma.worker.create({
          data: {
            companyId: testCompany.id,
            warehouseId: wh.id,
            displayName: accounts.OPERATOR.fullName,
            userId: op.id,
            status: 'active',
            roles: { createMany: { data: [{ role: 'picker' }, { role: 'packer' }] } },
          },
        });
        console.log('OPERATOR worker profile provisioned');
      }
    }
  } catch (e) {
    console.log('OPERATOR worker provision note:', String(e.message).slice(0, 160));
  }

  const lines = [
    '# Generated by qa/scripts/create-qa-accounts.mjs — NEVER commit. chmod 600.',
    'QA_IGNORE_TLS=1',
    'QA_ADMIN_URL=https://staging-admin.emdadsy.com',
    'QA_CLIENT_URL=https://staging-client.emdadsy.com',
    'QA_API_URL=http://127.0.0.1:3001/api',
    '',
    `QA_SUPERADMIN_EMAIL=${accounts.SUPERADMIN.email}`,
    `QA_SUPERADMIN_PASSWORD=${passwords.SUPERADMIN}`,
    `QA_OPERATOR_EMAIL=${accounts.OPERATOR.email}`,
    `QA_OPERATOR_PASSWORD=${passwords.OPERATOR}`,
    `QA_ACCOUNTANT_EMAIL=${accounts.ACCOUNTANT.email}`,
    `QA_ACCOUNTANT_PASSWORD=${passwords.ACCOUNTANT}`,
    `QA_MANAGER_EMAIL=${accounts.MANAGER.email}`,
    `QA_MANAGER_PASSWORD=${passwords.MANAGER}`,
    `QA_CLIENTADMIN_EMAIL=${accounts.CLIENTADMIN.email}`,
    `QA_CLIENTADMIN_PASSWORD=${passwords.CLIENTADMIN}`,
    `QA_CLIENTSTAFF_EMAIL=${accounts.CLIENTSTAFF.email}`,
    `QA_CLIENTSTAFF_PASSWORD=${passwords.CLIENTSTAFF}`,
    `QA_CLIENTB_EMAIL=${accounts.CLIENTB.email}`,
    `QA_CLIENTB_PASSWORD=${passwords.CLIENTB}`,
    '',
    `QA_TEST_COMPANY_ID=${testCompany.id}`,
    productId ? `QA_TEST_PRODUCT_ID=${productId}` : '# QA_TEST_PRODUCT_ID= BLOCKED(no stock product)',
    `QA_COMPANY_B_ID=${companyB.id}`,
    '',
  ];

  mkdirSync(dirname(ENV_QA), { recursive: true });
  writeFileSync(ENV_QA, lines.join('\n'), { mode: 0o600 });
  chmodSync(ENV_QA, 0o600);
  console.log('WROTE qa/.env.qa (chmod 600) — passwords not printed');
  console.log(
    'SUMMARY',
    results.map((r) => `${r.key}:${r.ok ? r.action : 'FAIL'}`).join(' '),
  );
}

main()
  .catch((e) => {
    console.error('FATAL', e.message);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

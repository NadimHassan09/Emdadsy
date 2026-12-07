// Shared helpers for the fake carrier APIs. No dependencies: Node 20+ only.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function parseJson(buf) {
  if (!buf || buf.length === 0) return { ok: true, value: undefined };
  try {
    return { ok: true, value: JSON.parse(buf.toString('utf8')) };
  } catch {
    return { ok: false, value: undefined };
  }
}

export function send(res, status, body, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    ...headers,
  });
  res.end(text);
}

export const nowSec = () => Math.floor(Date.now() / 1000);
export const nowIso = () => new Date().toISOString();
export const sha256Hex = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const hmacHex = (secret, body) => crypto.createHmac('sha256', secret).update(body).digest('hex');
export const randomDigits = (n) => Array.from({ length: n }, () => crypto.randomInt(0, 10)).join('');
export const uuid = () => crypto.randomUUID();

/** Mask a name the way Babel's public tracking does: first letter, then stars. */
export function maskName(name) {
  return String(name || '')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0] + '*'.repeat(Math.max(1, w.length - 1)))
    .join(' ');
}

/** Small JSON-file store so shipments survive a restart of the fake server. */
export class Store {
  constructor(file) {
    this.file = file;
    this.data = {};
    try {
      this.data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      this.data = {};
    }
    this.timer = null;
  }
  bucket(name) {
    if (!this.data[name]) this.data[name] = {};
    return this.data[name];
  }
  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
    }, 50);
  }
}

/**
 * Where webhooks really go. Real carriers require an https URL at registration; locally our backend is
 * plain http. FAKE_WEBHOOK_TARGET (e.g. http://127.0.0.1:3000) replaces the registered URL's origin when
 * the fake server delivers, so the https rule is still enforced at registration time.
 */
export function deliveryUrl(registeredUrl) {
  const override = (process.env.FAKE_WEBHOOK_TARGET || '').trim();
  if (!override) return registeredUrl;
  const u = new URL(registeredUrl);
  const o = new URL(override);
  return `${o.origin}${u.pathname}${u.search}`;
}

export const webhookLog = [];

export async function postWebhook(carrier, url, rawBody, headers) {
  const target = deliveryUrl(url);
  const entry = { carrier, at: nowIso(), url: target, headers, body: rawBody, status: null, response: null };
  try {
    const res = await fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: rawBody,
    });
    entry.status = res.status;
    entry.response = (await res.text()).slice(0, 2000);
  } catch (err) {
    entry.status = 0;
    entry.response = String(err?.message || err);
  }
  webhookLog.push(entry);
  if (webhookLog.length > 500) webhookLog.shift();
  return entry;
}

export function basicAuth(req) {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Basic ')) return null;
  const [u, ...rest] = Buffer.from(h.slice(6), 'base64').toString('utf8').split(':');
  return { username: u, password: rest.join(':') };
}

/** Distance in km between two points. */
export function haversineKm(a, b) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Nudge a point by up to ~300 m: a courier's phone GPS moves between polls. */
export function jitter(p) {
  return {
    lat: Number((p.lat + (Math.random() - 0.5) * 0.006).toFixed(6)),
    lng: Number((p.lng + (Math.random() - 0.5) * 0.006).toFixed(6)),
  };
}

#!/usr/bin/env node
// One local server for all fake carrier APIs. Start: node tools/fake-carriers/server.mjs
// Point the backend at it (see README): BABEL_BASE_URL=http://host:4010/babel/api/v1/webservice.php, etc.
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store, parseJson, readBody, send, webhookLog } from './lib/common.mjs';
import { createBabel } from './carriers/babel.mjs';
import { createSena } from './carriers/sena.mjs';
import { createSila } from './carriers/sila.mjs';
import { createFatih } from './carriers/fatih.mjs';
import { createJoud } from './carriers/joud.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4010);
const store = new Store(process.env.FAKE_STATE_FILE || path.join(here, '.state', 'state.json'));

const babel = createBabel(store);
const sena = createSena(store);
const sila = createSila(store);
const fatih = createFatih(store);
const joud = createJoud(store);
const carriers = { babel, sena, sila, fatih, joud };

const PREFIX = [
  ['/babel/api/v1/webservice.php', 'babel'],
  ['/sena/api/v1/merchant', 'sena'],
  ['/sila/functions/v1/public-api', 'sila'],
  ['/fatih/api/v2', 'fatih'],
  ['/joud', 'joud'],
];

async function control(req, res, parts, body, query) {
  // GET  /_control/log                       webhook deliveries (newest last)
  // GET  /_control/:carrier/shipments        what the carrier has on file
  // POST /_control/:carrier/:id/event        carrier-side change (+ webhook unless {"webhook":false})
  // POST /_control/sena|fatih/webhook        dashboard webhook settings {url, secret}
  const [carrier, id, action] = parts;
  if (carrier === 'log') return send(res, 200, webhookLog.slice(-Number(query.get('limit') || 50)));
  if (carrier === 'health') return send(res, 200, { ok: true });
  const c = carriers[carrier];
  if (!c) return send(res, 404, { error: 'unknown carrier' });
  if (req.method === 'GET' && id === 'shipments') {
    return send(res, 200, c.shipments || c.cargos || c.orders);
  }
  if (req.method === 'POST' && id === 'webhook' && (carrier === 'sena' || carrier === 'fatih')) {
    Object.assign(c.cfg, { url: body?.url, secret: body?.secret });
    store.save();
    return send(res, 200, { ok: true });
  }
  if (req.method === 'POST' && action === 'event') {
    const r = await c.pushEvent(decodeURIComponent(id), body || {});
    return send(res, r.error ? 404 : 200, r);
  }
  return send(res, 404, { error: 'unknown control route' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const raw = await readBody(req);
  const parsed = parseJson(raw);
  if (process.env.FAKE_LOG !== '0') console.log(`${new Date().toISOString()} ${req.method} ${url.pathname}`);
  try {
    if (url.pathname.startsWith('/_control/')) {
      return await control(req, res, url.pathname.slice('/_control/'.length).split('/'), parsed.value, url.searchParams);
    }
    if (url.pathname.startsWith('/babel/documents/awb.php')) {
      return send(res, 200, `Babel AWB ${url.searchParams.get('uid')}`);
    }
    for (const [prefix, name] of PREFIX) {
      if (url.pathname === prefix || url.pathname.startsWith(`${prefix}/`)) {
        const route = url.pathname.slice(prefix.length) || '/';
        if (!parsed.ok) {
          return name === 'babel'
            ? send(res, 400, { status: 'error', errorMessage: 'Unknown Request' })
            : send(res, 400, { message: 'Malformed JSON' });
        }
        if (name === 'babel') return await babel.handle(req, res, route.replace(/^\//, ''), parsed.value);
        return await carriers[name].handle(req, res, route, parsed.value, url.searchParams);
      }
    }
    send(res, 404, { error: 'not found' });
  } catch (err) {
    console.error(err);
    send(res, 500, { error: String(err?.message || err) });
  }
});

server.listen(PORT, '0.0.0.0', () => console.log(`fake carriers listening on :${PORT}`));

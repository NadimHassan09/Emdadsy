# Fake carrier APIs (local testing only)

One Node server (no dependencies) that answers like the five carriers we integrate with, so the
whole shipping flow can be run locally: quote, create, label, cancel, tracking polls and signed webhooks.
It never talks to a real carrier, and no real account is needed.

```
node tools/fake-carriers/server.mjs                     # port 4010 (PORT=...)
FAKE_WEBHOOK_TARGET=http://127.0.0.1:28300 node ...    # where webhooks really go (see below)
```

| Carrier | Base URL to set on the backend | Auth the fake accepts (fake values) | Built from |
|---|---|---|---|
| Babel Express | `BABEL_BASE_URL=http://host:4010/babel/api/v1/webservice.php` | Basic `emdad.reseller` / `Babel-Fake-2026` (`BABEL_ACCOUNTS`) | Babel's published OpenAPI + webhooks.yaml, plus production behaviour (below) |
| SENA Express | `SENA_EXPRESS_BASE_URL=http://host:4010/sena/api/v1/merchant` | `X-SENA-API-Key: sena_mk_7Qd2Lx9VbR4pT1zW8nE3` (`SENA_API_KEYS`) | SENA's merchant integration guide (PDF) |
| Sila | `SILA_SY_BASE_URL=http://host:4010/sila/functions/v1/public-api` | `X-API-Key: sila_live_4f8K2mQx7RtB9vLc3NpZ6wYd1HsJ0aEu` (`SILA_API_KEYS`) | Sila's integration guide for Emdad (PDF); tracking rows follow our adapter |
| Fatih Cargo | `FATIH_CARGO_BASE_URL=http://host:4010/fatih/api/v2` | `Bearer fck_live_Hn3Wq8Zr5Tb2Ym7Kp4Vd` (`FATIH_API_KEYS`) | **No public docs** (login-only). Follows our adapter's types and Standard Webhooks signing |
| Delivery Joud | `DELIVERY_JOUD_BASE_URL=http://host:4010/joud` | JSON-RPC `login` `emdad.wh@joud`, `password` `Joud-Fake-2026`, db `deliveroojoud` (`JOUD_ACCOUNTS`) | **No public docs** (Olivery). Follows our adapter and the live shapes it notes. No webhooks |

`docker-compose.fake-carriers.yml` is an overlay that sets all five URLs on a throwaway stack.

## Babel production behaviours reproduced on purpose

- `trackShipment` sets `isDelivered: true` and `deliverDate` when a shipment is closed, also for a
  return (`CreatedFollowupShipment`, `ReturnedToSender`). Push `ArrivedToHub` with
  `"statusText": "بانتظار الاعادة الى المرسل", "close": true` for the "waiting to return" case.
- Once out for delivery, `lastLocation` (courier GPS) moves on every call, also after closing, so two
  polls are never byte-identical.
- `getAWBPdf` answers in the documented field `base64`.
- `registerWebhook` enforces the documented rules: key of 32+ characters, https URL, a `{type:"test"}`
  POST that must get HTTP 200, at least one valid event. `Created` cannot be subscribed.
- Undocumented, assumed: `deleteShipment` is refused once the shipment left `Created`.

## Control API (what a carrier's hub, courier or dashboard would do)

```
GET  /_control/log                          webhook deliveries with status and response
GET  /_control/{carrier}/shipments          what the carrier has on file
POST /_control/{carrier}/{id}/event         carrier-side change; sends the signed webhook unless "webhook": false
POST /_control/sena/webhook                 {url, secret}: SENA/Fatih set these in their dashboard
POST /_control/fatih/webhook                {url, secret}
```

Event bodies: Babel `{code, text?, statusText?, location?, details?, close?}`; SENA `{status}`;
Sila `{status}` or `{courier_barcode}`; Fatih `{status}`; Joud `{status}` (Arabic status name, no webhook).

Webhooks: carriers require https at registration while the local backend is plain http.
`FAKE_WEBHOOK_TARGET` keeps the registered URL's path and swaps the origin when delivering.

State is kept in `tools/fake-carriers/.state/state.json` (git-ignored). Delete it to start clean.

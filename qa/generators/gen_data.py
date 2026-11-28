#!/usr/bin/env python3
"""Generate qa/data/*.json from the phase-1 inventories (single source of truth = docs/testing/generated + 04b).
Run: python3 qa/generators/gen_data.py
Specs in qa/tests/generated/* are hand-written loops over these JSON files, so regenerating
the data re-generates the whole battery without touching test code."""
import json, re, pathlib
ROOT = pathlib.Path(__file__).resolve().parents[2]
DOCS = ROOT / 'docs/testing'
OUT = ROOT / 'qa/data'; OUT.mkdir(parents=True, exist_ok=True)

# ---- endpoints -------------------------------------------------------------
# Routes that are public by design (OAuth redirects/callbacks, health probes) — verified 15 Nov against staging.
PUBLIC_EXTRA = re.compile(r'(/google/(login|callback|link-callback)$|/google-drive/callback$|^/ops/health/)')
rows = []
for line in (DOCS / 'generated/ENDPOINT_CATALOGUE.md').read_text().splitlines():
    m = re.match(r'\| (E\d{3}) \| ([^|]*)\| (\w+) \| ([^|]*)\| ([^|]*)\| ([^|]*)\| ([^|]*)\|', line)
    if not m: continue
    eid, module, method, path, ann, guards, ctrl = [x.strip() for x in m.groups()]
    is_client = path.startswith('/client/')
    rows.append(dict(id=eid, module=module, method=method, path=path,
                     realm='client' if is_client else 'admin',
                     public=(('public' in ann.lower()) and not guards) or bool(PUBLIC_EXTRA.search(path)),
                     guards=[g.strip() for g in guards.split(',') if g.strip()],
                     params=re.findall(r':(\w+)', path)))
(OUT / 'endpoints.json').write_text(json.dumps(rows, indent=1))
print('endpoints', len(rows), 'public-annotated', sum(r['public'] for r in rows))

# ---- admin pages -----------------------------------------------------------
admin = json.loads((DOCS / 'generated/pages_admin.json').read_text())
pages = [dict(app='admin', route=p['route'], kind=p['kind'], seq=p['seq']) for p in admin]

# ---- client pages (parse 04b table) ---------------------------------------
for line in (DOCS / '04b-e2e-page-catalogue-client.md').read_text().splitlines():
    m = re.match(r'\| `([^`]+)` \| (\w+) \|', line)
    if m and m.group(1) not in ('Route',) and '*' not in m.group(1):
        pages.append(dict(app='client', route=m.group(1), kind=m.group(2), seq=0))
(OUT / 'pages.json').write_text(json.dumps(pages, indent=1))
print('pages', len(pages), 'static', sum(':' not in p['route'] for p in pages))

# apply real per-route guards (EP-04 must not expect 403 on unguarded routes)
import subprocess, sys
subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name("real_guards.py"))], check=True)

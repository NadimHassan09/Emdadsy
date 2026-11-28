#!/usr/bin/env python3
"""Derive the REAL guard set per (METHOD, path) from backend controllers (class- + method-level @UseGuards)
and overwrite `guards` in qa/data/endpoints.json. The phase-1 inventory attributed guards per controller, which
made EP-04 expect 403 on routes that are not guarded (e.g. GET /warehouses)."""
import re, json, pathlib
ROOT = pathlib.Path(__file__).resolve().parents[2]
SRC = ROOT/'backend/src'
VERB = re.compile(r"@(Get|Post|Put|Patch|Delete)\(\s*(?:'([^']*)'|\"([^\"]*)\")?\s*\)")
CTRL = re.compile(r"@Controller\(\s*(?:'([^']*)'|\"([^\"]*)\")?\s*\)")
GUARDS = re.compile(r"@UseGuards\(([^)]*)\)")
def norm(p): return re.sub(r':[A-Za-z_]+', ':p', '/' + p.strip('/')).rstrip('/') or '/'
table = {}
for f in SRC.rglob('*.controller.ts'):
    lines = f.read_text().splitlines()
    cls_guards, prefix, pending = [], '', []
    in_class = False
    for ln in lines:
        s = ln.strip()
        if not in_class:
            m = CTRL.search(s)
            if m: prefix = m.group(1) or m.group(2) or ''
            g = GUARDS.search(s)
            if g: cls_guards += [x.strip() for x in g.group(1).split(',') if x.strip()]
            if s.startswith('export class'): in_class = True; pending = []
            continue
        g = GUARDS.search(s)
        if g: pending += [x.strip() for x in g.group(1).split(',') if x.strip()]
        v = VERB.search(s)
        if v:
            path = v.group(2) or v.group(3) or ''
            full = norm(prefix + '/' + path)
            table[(v.group(1).upper(), full)] = sorted(set(cls_guards + pending))
            pending = []
        elif re.match(r'^(async\s+)?[a-zA-Z_]+\(', s) and not s.startswith('@'):
            pending = []
p = ROOT/'qa/data/endpoints.json'
d = json.loads(p.read_text()); changed = 0; unknown = 0
for e in d:
    k = (e['method'], norm(re.sub(r'^/api', '', e['path'])))
    if k in table:
        new = table[k]
        if new != sorted(e['guards']): changed += 1
        e['guards'] = new
    else:
        unknown += 1
p.write_text(json.dumps(d, indent=1))
print('real guards applied: changed', changed, 'unmatched', unknown, 'of', len(d))

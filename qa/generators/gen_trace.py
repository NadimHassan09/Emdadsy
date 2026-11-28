#!/usr/bin/env python3
"""Traceability: plan test IDs (first cell of table rows in docs/testing/0*-1*.md) vs qa/ specs.
A spec covers a plan ID if the ID appears in a test title [ID] or in a `// covers: A, B-*, C-001..012` comment.
Output: qa/TRACE.md + exit code 1 if anything uncovered (use in CI).
"""
import re, pathlib, sys, collections
ROOT = pathlib.Path(__file__).resolve().parents[2]
DOCS = ROOT/'docs/testing'
ID = r'[A-Z][A-Z0-9]{1,5}(?:-[A-Z0-9]{1,8}){0,3}-\d{1,3}[a-z]?'
plan = collections.OrderedDict()   # id -> (file, title)
for f in sorted(DOCS.glob('[0-1][0-9]-*.md')):
    if f.name.startswith(('14','15','16','17','18','19')): continue
    for line in f.read_text().splitlines():
        m = re.match(r'\|\s*\**(%s)\**(?:\s+P\d)?\s*\|\s*([^|]*)\|' % ID, line)
        if m and m.group(1) not in plan: plan[m.group(1)] = (f.name[:2], m.group(2).strip()[:90])
code = ''
for f in (ROOT/'qa/tests').rglob('*.ts'): code += f.read_text()
covered_exact = set(re.findall(r'\[(%s)\]' % ID, code)) | set(re.findall(r'\b(%s)\b' % ID, code))
rules = []
for m in re.finditer(r'covers:\s*([^\n*]+)', code):
    for tok in re.split(r'[,\s]+', m.group(1).strip()):
        if tok: rules.append(tok)
def covered(i):
    if i in covered_exact: return True
    for r in rules:
        if r.endswith('*') and i.startswith(r[:-1]): return True
        mm = re.match(r'(.+?-)(\d+)\.\.(\d+)$', r)
        if mm and i.startswith(mm.group(1)):
            n = re.search(r'(\d+)[a-z]?$', i); 
            if n and int(mm.group(2)) <= int(n.group(1)) <= int(mm.group(3)): return True
    return False
rows, miss = [], collections.defaultdict(list)
byfile = collections.defaultdict(lambda: [0,0])
for i,(f,t) in plan.items():
    ok = covered(i); byfile[f][0]+=1; byfile[f][1]+=ok
    if not ok: miss[f].append((i,t))
out = ['# QA traceability (generated)','',f'Plan IDs: {len(plan)} · covered: {sum(v[1] for v in byfile.values())} · MISSING: {sum(len(v) for v in miss.values())}','','| Plan file | IDs | covered | missing |','|---|---|---|---|']
for f,(n,c) in sorted(byfile.items()): out.append(f'| {f} | {n} | {c} | {n-c} |')
for f,l in sorted(miss.items()):
    out += ['', f'## Missing — file {f}', '']; out += [f'- `{i}` {t}' for i,t in l]
# page-specific cases PAxxx.n (admin, 04a) and PCxxx.n (client, 04b)
PG = r'P[AC]\d{3}\.\d+'
pg_plan = collections.OrderedDict()
for fn in ('04a-e2e-page-catalogue-admin.md','04b-e2e-page-catalogue-client.md'):
    for i in re.findall(r'\b(%s)\b' % PG, (DOCS/fn).read_text()): pg_plan.setdefault(i, fn[:3])
pg_code = set(re.findall(r'\b(%s)\b' % PG, code))
pg_miss = [i for i in pg_plan if i not in pg_code]
out += ['', f'Page cases (PA/PC): {len(pg_plan)} · covered: {len(pg_plan)-len(pg_miss)} · MISSING: {len(pg_miss)}']
if pg_miss: out += ['', '## Missing — page cases', ''] + [f'- `{i}`' for i in pg_miss]
miss['pg'] = [(i,'page case') for i in pg_miss]
(ROOT/'qa/TRACE.md').write_text('\n'.join(out)+'\n')
print('page cases', len(pg_plan), 'missing', len(pg_miss)); print('plan', len(plan), 'missing', sum(len(v) for k,v in miss.items() if k!='pg'))
for f,(n,c) in sorted(byfile.items()): print(f, n, c)
sys.exit(1 if miss else 0)

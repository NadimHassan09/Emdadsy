#!/usr/bin/env python3
"""Cluster failures from qa/reports/results.json (why-reporter output).
Usage: python3 qa/scripts/cluster.py [results.json] [out.md]
Groups FAIL rows (unique id+project) by normalised error text; prints/writes a table. Labels are SUGGESTIONS only."""
import json, re, sys, collections, pathlib
src = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else 'qa/reports/results.json')
out = pathlib.Path(sys.argv[2]) if len(sys.argv) > 2 else None
rows = json.loads(src.read_text())
ansi = re.compile(r'\x1b\[[0-9;]*m')
def norm(m):
    m = ansi.sub('', m or '')
    m = re.sub(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '<uuid>', m)
    m = re.sub(r'\b\d{2,}\b', '<n>', m)
    m = re.sub(r'QA-[A-Za-z0-9-]+', 'QA-x', m)
    first = [l for l in m.splitlines() if l.strip()][:2]
    return ' | '.join(x.strip() for x in first)[:220]
fails = {}
for r in rows:
    if str(r.get('status')).upper() != 'FAIL': continue
    fails[(r.get('id'), r.get('project'))] = r
cl = collections.defaultdict(list)
for (i, p), r in fails.items():
    cl[norm(r.get('why') or r.get('error') or '')].append(i)
lines = [f'# Failure clusters ({len(fails)} unique failing tests, {len(cl)} clusters)', '', '| # | count | blocking | message (normalised) | example IDs |', '|---|---|---|---|---|']
for n, (msg, ids) in enumerate(sorted(cl.items(), key=lambda kv: -len(kv[1])), 1):
    blk = sum(1 for i in ids if str(next(v for k, v in fails.items() if k[0] == i).get('gate')) == 'blocking')
    lines.append(f'| {n} | {len(ids)} | {blk} | {msg.replace("|", "/")} | {", ".join(sorted(set(ids))[:6])} |')
text = '\n'.join(lines)
print(text[:9000])
if out: out.write_text(text + '\n')

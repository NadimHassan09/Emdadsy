#!/usr/bin/env node
/**
 * Finance problem tree: validate the single source of truth and generate every derived file.
 * Zero dependencies (Node 22+). See docs/finance/tree/README.md.
 *
 *   node docs/finance/tools/tree.mjs build     validate, then (re)generate docs/finance/tree/generated/*
 *   node docs/finance/tools/tree.mjs check     validate, and fail if generated files are out of date
 *   node docs/finance/tools/tree.mjs validate  validate only
 *
 * Options: --input <tree.json> --out <dir>   (defaults: the real tree and its generated/ folder)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const FINANCE_DIR = resolve(HERE, '..');
export const REPO_ROOT = resolve(FINANCE_DIR, '..', '..');

export const KINDS = ['root', 'area', 'problem', 'leaf'];
export const STATUSES = ['proposed', 'analysing', 'needs-decision', 'ready', 'in-progress', 'done', 'dropped'];
export const CLASSIFICATIONS = ['working', 'partial', 'broken', 'configuration', 'missing', 'unknown'];
export const FACT_TYPES = ['requirement', 'capability', 'defect', 'assumption', 'question'];
export const EVIDENCE = ['owner', 'code', 'test', 'observed', 'uncertain'];
export const TEST_KINDS = ['unit', 'integration', 'ui', 'e2e'];
/** CI gates: the job id in .github/workflows/ci.yml and the file pattern that job runs. */
export const GATES = {
  backend: { job: 'backend', pattern: /^backend\/src\/.+\.unit\.spec\.ts$/, what: 'backend/src/**/*.unit.spec.ts (Jest)' },
  'backend-db': { job: 'backend-db', pattern: /^backend\/src\/.+\.ts$/, what: 'backend/src/**/*.ts run by a test:integration:* script listed in ci.yml' },
  frontend: { job: 'frontend', pattern: /^frontend\/src\/.+\.unit\.spec\.tsx?$/, what: 'frontend/src/**/*.unit.spec.ts(x) (Vitest)' },
  'client-frontend': { job: 'client-frontend', pattern: /^client-frontend\/src\/.+\.unit\.spec\.tsx?$/, what: 'client-frontend/src/**/*.unit.spec.ts(x) (Vitest)' },
  docker: { job: 'docker', pattern: /.+/, what: 'a check run by the Docker job' },
  e2e: { job: 'e2e', pattern: /^frontend\/e2e\/flows\/.+\.spec\.ts$/, what: 'frontend/e2e/flows/*.spec.ts (Playwright in a real browser)' },
  'finance-tree': { job: 'finance-tree', pattern: /^docs\/finance\/tools\/.+\.test\.mjs$/, what: 'docs/finance/tools/*.test.mjs (node --test)' },
};
const ALLOWED_PARENT = { area: ['root'], problem: ['area', 'problem'], leaf: ['area', 'problem'] };
const ID_RE = /^(ROOT|FIN-\d{4})$/;
const DECISION_RE = /^D-\d{3}$/;
const HISTORICAL_RE = /^H-\d{3}$/;
const ACTIVE = (n) => n.status !== 'dropped';

// ---------------------------------------------------------------------------------------------
// Inputs

export function loadJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** Decision ID -> status, from "## D-### ..." headings and their "- Status: ..." line. */
export function parseDecisions(markdown) {
  const out = new Map();
  let current = null;
  for (const line of markdown.split(/\r?\n/)) {
    const h = line.match(/^##\s+(D-\d{3})\b/);
    if (h) {
      current = h[1];
      out.set(current, 'unknown');
      continue;
    }
    if (line.startsWith('## ')) current = null;
    const s = current && line.match(/^-\s*Status:\s*([a-z-]+)/i);
    if (s) out.set(current, s[1].toLowerCase());
  }
  return out;
}

/** Historical anomaly IDs from "## H-### ..." headings. */
export function parseHistorical(markdown) {
  return new Set([...markdown.matchAll(/^##\s+(H-\d{3})\b/gm)].map((m) => m[1]));
}

export function defaultContext(repoRoot = REPO_ROOT, financeDir = FINANCE_DIR) {
  const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
  const backendPkg = read(join(repoRoot, 'backend', 'package.json'));
  return {
    repoRoot,
    decisions: parseDecisions(read(join(financeDir, 'DECISIONS.md'))),
    historical: parseHistorical(read(join(financeDir, 'HISTORICAL-ANOMALIES.md'))),
    ciYaml: read(join(repoRoot, '.github', 'workflows', 'ci.yml')),
    backendScripts: backendPkg ? Object.keys(JSON.parse(backendPkg).scripts ?? {}) : [],
    fileExists: (rel) => existsSync(join(repoRoot, rel)),
    readFile: (rel) => read(join(repoRoot, rel)),
  };
}

// ---------------------------------------------------------------------------------------------
// Structure

export function index(tree) {
  const byId = new Map();
  const children = new Map();
  const dependents = new Map();
  for (const n of tree.nodes ?? []) {
    byId.set(n.id, n);
    children.set(n.id, []);
    dependents.set(n.id, []);
  }
  for (const n of tree.nodes ?? []) {
    if (n.parent && children.has(n.parent)) children.get(n.parent).push(n.id);
    for (const d of n.dependsOn ?? []) if (dependents.has(d)) dependents.get(d).push(n.id);
  }
  return { byId, children, dependents };
}

function ancestors(id, byId) {
  const out = [];
  const seen = new Set();
  let cur = byId.get(id)?.parent;
  while (cur && byId.has(cur) && !seen.has(cur)) {
    seen.add(cur);
    out.push(cur);
    cur = byId.get(cur).parent;
  }
  return out;
}

function findDependencyCycle(nodes) {
  const graph = new Map(nodes.map((n) => [n.id, n.dependsOn ?? []]));
  const state = new Map();
  const stack = [];
  const visit = (id) => {
    state.set(id, 1);
    stack.push(id);
    for (const d of graph.get(id) ?? []) {
      if (!graph.has(d)) continue;
      if (state.get(d) === 1) return [...stack.slice(stack.indexOf(d)), d];
      if (!state.get(d)) {
        const c = visit(d);
        if (c) return c;
      }
    }
    stack.pop();
    state.set(id, 2);
    return null;
  };
  for (const id of graph.keys()) {
    if (!state.get(id)) {
      const c = visit(id);
      if (c) return c;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Validation

export function validate(tree, ctx) {
  const errors = [];
  const warnings = [];
  const err = (id, msg) => errors.push(`${id ?? '?'}: ${msg}`);
  const warn = (id, msg) => warnings.push(`${id ?? '?'}: ${msg}`);

  if (tree?.schemaVersion !== 1) err('tree', 'schemaVersion must be 1');
  if (!Array.isArray(tree?.nodes)) {
    err('tree', 'nodes must be an array');
    return { errors, warnings };
  }

  const seen = new Set();
  for (const n of tree.nodes) {
    if (!ID_RE.test(n.id ?? '')) err(n.id, 'id must be ROOT or FIN-#### (four digits)');
    if (seen.has(n.id)) err(n.id, 'duplicate id');
    seen.add(n.id);
  }
  const { byId, children } = index(tree);

  const roots = tree.nodes.filter((n) => n.kind === 'root');
  if (roots.length !== 1) err('tree', `exactly one root node required (found ${roots.length})`);

  for (const n of tree.nodes) {
    const id = n.id;
    if (!KINDS.includes(n.kind)) err(id, `kind must be one of ${KINDS.join(', ')}`);
    if (!n.title?.trim()) err(id, 'title is required');
    if (!STATUSES.includes(n.status)) err(id, `status must be one of ${STATUSES.join(', ')}`);
    if (n.classification != null && !CLASSIFICATIONS.includes(n.classification)) {
      err(id, `classification must be null or one of ${CLASSIFICATIONS.join(', ')}`);
    }

    // Hierarchy.
    if (n.kind === 'root') {
      if (id !== 'ROOT') err(id, 'the root node id must be ROOT');
      if (n.parent != null) err(id, 'the root has no parent');
    } else if (KINDS.includes(n.kind)) {
      const p = byId.get(n.parent);
      if (!p) err(id, `parent "${n.parent}" does not exist`);
      else if (!ALLOWED_PARENT[n.kind].includes(p.kind)) {
        err(id, `a ${n.kind} cannot be under a ${p.kind} (allowed: ${ALLOWED_PARENT[n.kind].join(', ')})`);
      }
    }
    if (n.kind === 'leaf' && children.get(id)?.length) err(id, 'a leaf cannot have children; make it a problem');
    const anc = ancestors(id, byId);
    if (anc.includes(id)) err(id, 'parent chain loops back to itself');

    // Dependencies.
    const deps = n.dependsOn ?? [];
    if (!Array.isArray(deps)) err(id, 'dependsOn must be an array');
    for (const d of Array.isArray(deps) ? deps : []) {
      if (d === id) err(id, 'cannot depend on itself');
      else if (!byId.has(d)) err(id, `depends on unknown node "${d}"`);
      else if (anc.includes(d)) err(id, `cannot depend on its own ancestor ${d} (a parent is done only after its children)`);
      else if (ancestors(d, byId).includes(id)) err(id, `cannot depend on its own descendant ${d}; descendants are covered by the hierarchy`);
    }
    if (new Set(deps).size !== deps.length) err(id, 'dependsOn lists a node twice');

    // Facts.
    for (const [i, f] of (n.facts ?? []).entries()) {
      if (!FACT_TYPES.includes(f.type)) err(id, `facts[${i}].type must be one of ${FACT_TYPES.join(', ')}`);
      if (!EVIDENCE.includes(f.evidence)) err(id, `facts[${i}].evidence must be one of ${EVIDENCE.join(', ')}`);
      if (!f.text?.trim()) err(id, `facts[${i}].text is required`);
      if (f.type === 'requirement' && f.evidence !== 'owner') {
        err(id, `facts[${i}] is a requirement, so its evidence must be "owner" (an assumption is never a requirement)`);
      }
      if (['capability', 'defect'].includes(f.type) && ['code', 'test', 'observed'].includes(f.evidence) && !f.ref?.trim()) {
        err(id, `facts[${i}] (${f.type}, evidence ${f.evidence}) needs a ref: file:line, test name, or environment + steps`);
      }
    }

    // Decisions and historical references.
    for (const d of n.decisions ?? []) {
      if (!DECISION_RE.test(d)) err(id, `decision "${d}" must look like D-###`);
      else if (!ctx.decisions.has(d)) err(id, `decision ${d} is not in DECISIONS.md`);
    }
    for (const h of n.historicalRefs ?? []) {
      if (!HISTORICAL_RE.test(h)) err(id, `historical reference "${h}" must look like H-###`);
      else if (!ctx.historical.has(h)) err(id, `historical anomaly ${h} is not in HISTORICAL-ANOMALIES.md`);
    }

    // Tests.
    for (const [i, t] of (n.tests ?? []).entries()) {
      const where = `tests[${i}]`;
      if (!t.file?.trim()) err(id, `${where}.file is required`);
      if (!TEST_KINDS.includes(t.kind)) err(id, `${where}.kind must be one of ${TEST_KINDS.join(', ')}`);
      if (!GATES[t.gate]) err(id, `${where}.gate must be one of ${Object.keys(GATES).join(', ')}`);
      if (!Array.isArray(t.cases) || t.cases.length === 0) err(id, `${where}.cases must list at least one test case`);
      if (t.gate === 'backend-db' && !/^test:integration:[\w-]+$/.test(t.script ?? '')) {
        err(id, `${where}.script must name the test:integration:* npm script that runs it`);
      }
    }

    // Status rules.
    const questions = (n.facts ?? []).filter((f) => f.type === 'question');
    const proposedDecisions = (n.decisions ?? []).filter((d) => ctx.decisions.get(d) === 'proposed');
    if (n.status === 'needs-decision' && questions.length === 0 && proposedDecisions.length === 0) {
      err(id, 'status needs-decision requires a question fact or a proposed decision');
    }
    if (n.status === 'dropped' && !n.notes?.trim()) err(id, 'a dropped node needs notes explaining why');
    if (n.kind === 'leaf' && ['ready', 'in-progress', 'done'].includes(n.status)) {
      if (!n.expected?.trim()) err(id, `status ${n.status} requires the expected behaviour`);
      if (!n.verify?.trim()) err(id, `status ${n.status} requires how it will be verified`);
      if (questions.length) err(id, `status ${n.status} is not allowed while questions are open`);
    }
    if (n.status === 'done') checkDone(n, ctx, { byId, children }, err, warn);
    checkTests(n, ctx, err);
    if (n.kind === 'leaf' && n.status === 'proposed' && !n.why?.trim()) warn(id, 'proposed leaf without "why"');
  }

  const cycle = findDependencyCycle(tree.nodes);
  if (cycle) err(cycle[0], `dependency cycle: ${cycle.join(' -> ')}`);

  return { errors, warnings };
}

function checkDone(n, ctx, { byId, children }, err, warn) {
  const id = n.id;
  for (const d of n.dependsOn ?? []) {
    const dep = byId.get(d);
    if (dep && dep.status !== 'done') err(id, `done, but its dependency ${d} is ${dep.status}`);
  }
  for (const d of n.decisions ?? []) {
    const s = ctx.decisions.get(d);
    if (s && s !== 'approved') err(id, `done, but decision ${d} is ${s} (only approved decisions may be relied on)`);
  }
  if ((n.facts ?? []).some((f) => f.type === 'assumption')) err(id, 'done, but it still rests on an unconfirmed assumption');
  if ((n.facts ?? []).some((f) => f.evidence === 'uncertain')) warn(id, 'done with a fact whose evidence is still uncertain');

  if (n.kind !== 'leaf') {
    const kids = (children.get(id) ?? []).map((c) => byId.get(c));
    const open = kids.filter((k) => !['done', 'dropped'].includes(k.status));
    if (open.length) err(id, `done, but children are not: ${open.map((k) => `${k.id} (${k.status})`).join(', ')}`);
    const active = kids.filter(ACTIVE);
    const needsIntegration = n.kind === 'root' || active.length >= 2;
    if (needsIntegration && !(n.tests ?? []).length) {
      err(id, 'done, but no integration tests are listed (children must be verified together, not only alone)');
    }
  } else if (!(n.tests ?? []).length) {
    err(id, 'done, but no tests are listed (every resolved leaf leaves permanent tests behind)');
  }
}

/** Registered tests are checked on every node that lists them, done or not, so none can vanish. */
function checkTests(n, ctx, err) {
  const id = n.id;
  for (const [i, t] of (n.tests ?? []).entries()) {
    const where = `tests[${i}] ${t.file}`;
    const gate = GATES[t.gate];
    if (!t.file || !gate) continue;
    if (!ctx.fileExists(t.file)) {
      err(id, `${where} does not exist`);
      continue;
    }
    if (!gate.pattern.test(t.file)) err(id, `${where} is not a file the ${t.gate} gate runs (${gate.what})`);
    const content = ctx.readFile(t.file);
    if (!content.includes(id)) err(id, `${where} must mention ${id} in its test names (traceability)`);
    // A registered test case may never disappear silently: removing or renaming it fails the check.
    for (const c of t.cases ?? []) {
      if (!content.includes(c)) err(id, `${where}: test case "${c}" is not in the file (removed or renamed)`);
    }
    if (!new RegExp(`^  ${gate.job}:\\s*$`, 'm').test(ctx.ciYaml)) err(id, `${where}: CI job "${gate.job}" is not in ci.yml`);
    if (t.gate === 'backend-db' && t.script) {
      if (!ctx.backendScripts.includes(t.script)) err(id, `${where}: npm script ${t.script} is not in backend/package.json`);
      if (!ctx.ciYaml.includes(`npm run ${t.script}`)) err(id, `${where}: ci.yml does not run "npm run ${t.script}"`);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Derived data

export function derive(tree) {
  const { byId, children, dependents } = index(tree);
  const depth = new Map();
  const order = [];
  const walk = (id, d) => {
    depth.set(id, d);
    order.push(id);
    for (const c of children.get(id) ?? []) walk(c, d + 1);
  };
  const root = tree.nodes.find((n) => n.kind === 'root');
  if (root) walk(root.id, 0);
  const rollup = new Map();
  const roll = (id) => {
    const n = byId.get(id);
    const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
    if (n.kind === 'leaf') counts[n.status] += 1;
    for (const c of children.get(id) ?? []) {
      const sub = roll(c);
      for (const s of STATUSES) counts[s] += sub[s];
    }
    rollup.set(id, counts);
    return counts;
  };
  if (root) roll(root.id);
  const waitingOn = new Map(
    tree.nodes.map((n) => [
      n.id,
      (n.dependsOn ?? []).filter((d) => byId.has(d) && byId.get(d).status !== 'done' && byId.get(d).status !== 'dropped'),
    ]),
  );
  return { byId, children, dependents, depth, order, rollup, waitingOn };
}

// ---------------------------------------------------------------------------------------------
// Generators (deterministic: no timestamps, so "check" can compare)

const GENERATED_NOTE = (src) =>
  `<!-- GENERATED by docs/finance/tools/tree.mjs from ${src}. Do not edit: edit the JSON and run \`node docs/finance/tools/tree.mjs build\`. -->`;

const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

function statusLine(counts) {
  return STATUSES.filter((s) => counts[s]).map((s) => `${s} ${counts[s]}`).join(' · ') || 'no leaves';
}

function mermaidOverview(tree, dv) {
  const shown = dv.order.filter((id) => ['root', 'area', 'problem'].includes(dv.byId.get(id).kind));
  if (shown.length <= 1 && !dv.children.get('ROOT')?.length) return '';
  const label = (id) => {
    const n = dv.byId.get(id);
    const leaves = Object.values(dv.rollup.get(id) ?? {}).reduce((a, b) => a + b, 0);
    return `${id}<br/>${n.title}<br/>${n.status}${leaves ? ` · ${leaves} leaves` : ''}`.replace(/"/g, '#quot;');
  };
  const key = (id) => id.replace(/-/g, '_');
  const lines = ['```mermaid', 'flowchart LR'];
  for (const id of shown) lines.push(`  ${key(id)}["${label(id)}"]`);
  for (const id of shown) {
    for (const c of dv.children.get(id) ?? []) if (shown.includes(c)) lines.push(`  ${key(id)} --> ${key(c)}`);
  }
  for (const id of shown) {
    for (const d of dv.byId.get(id).dependsOn ?? []) if (shown.includes(d)) lines.push(`  ${key(id)} -. depends on .-> ${key(d)}`);
  }
  lines.push('```');
  return lines.join('\n');
}

export function generateProblemTreeMd(tree, dv, src) {
  const out = [GENERATED_NOTE(src), '', `# ${tree.title ?? 'Problem tree'}`, ''];
  out.push(`Leaves: ${statusLine(dv.rollup.get('ROOT') ?? {})}`, '');
  const overview = mermaidOverview(tree, dv);
  if (overview) out.push('## Overview (root, areas and problems)', '', overview, '');
  out.push('## Outline', '');
  for (const id of dv.order) {
    const n = dv.byId.get(id);
    const indent = '  '.repeat(dv.depth.get(id));
    const cls = n.classification ? ` · ${n.classification}` : '';
    const wait = dv.waitingOn.get(id).length ? ` · waiting on ${dv.waitingOn.get(id).join(', ')}` : '';
    out.push(`${indent}- **${id}** ${n.title} _(${n.kind} · ${n.status}${cls}${wait})_`);
  }
  out.push('');
  const detailed = dv.order.filter((id) => dv.byId.get(id).kind !== 'root');
  if (detailed.length) out.push('## Nodes', '');
  for (const id of detailed) {
    const n = dv.byId.get(id);
    out.push(`### ${id} ${n.title}`, '');
    out.push(`- Kind / status: ${n.kind} · ${n.status}${n.classification ? ` · ${n.classification}` : ''}`);
    out.push(`- Parent: ${n.parent}`);
    if (n.why) out.push(`- Why it matters: ${n.why}`);
    if (n.expected) out.push(`- Expected behaviour: ${n.expected}`);
    if (n.dependsOn?.length) out.push(`- Depends on: ${n.dependsOn.join(', ')}`);
    if (dv.dependents.get(id).length) out.push(`- Needed by: ${dv.dependents.get(id).join(', ')}`);
    if (n.affects?.length) out.push(`- Affects: ${n.affects.join(', ')}`);
    if (n.decisions?.length) out.push(`- Decisions: ${n.decisions.join(', ')}`);
    if (n.historicalRefs?.length) out.push(`- Historical anomalies: ${n.historicalRefs.join(', ')}`);
    for (const f of n.facts ?? []) out.push(`- ${f.type} (${f.evidence}${f.ref ? `: ${f.ref}` : ''}): ${f.text}`);
    if (n.verify) out.push(`- Verification: ${n.verify}`);
    for (const t of n.tests ?? []) out.push(`- Test (${t.kind}, gate ${t.gate}${t.script ? `, ${t.script}` : ''}): \`${t.file}\`: ${t.cases.join('; ')}`);
    if (n.notes) out.push(`- Notes: ${n.notes}`);
    out.push('');
  }
  return out.join('\n');
}

export function generateTraceabilityMd(tree, dv, src) {
  const out = [GENERATED_NOTE(src), '', '# Test traceability', ''];
  out.push('Which tests protect which node, and which CI gate runs them. A change that touches a node must', 'keep the tests of that node, its ancestors and its dependents passing.', '');
  const withTests = dv.order.filter((id) => (dv.byId.get(id).tests ?? []).length);
  out.push('## By node', '');
  if (!withTests.length) out.push('_No tests recorded yet._', '');
  else {
    out.push('| Node | Status | Expected behaviour | Tests (file · cases · gate) | Also protects |', '| --- | --- | --- | --- | --- |');
    for (const id of withTests) {
      const n = dv.byId.get(id);
      const tests = n.tests.map((t) => `\`${t.file}\` · ${t.cases.join('; ')} · ${t.gate}${t.script ? ` (${t.script})` : ''}`).join('<br/>');
      const protects = [...ancestors(id, dv.byId), ...dv.dependents.get(id)];
      out.push(`| ${id} ${esc(n.title)} | ${n.status} | ${esc(n.expected)} | ${esc(tests)} | ${protects.join(', ') || '-'} |`);
    }
    out.push('');
  }
  const byFile = new Map();
  const byGate = new Map();
  for (const id of withTests) {
    for (const t of dv.byId.get(id).tests) {
      byFile.set(t.file, [...(byFile.get(t.file) ?? []), id]);
      byGate.set(t.gate, [...new Set([...(byGate.get(t.gate) ?? []), id])]);
    }
  }
  out.push('## By test file', '');
  if (!byFile.size) out.push('_None yet._', '');
  else {
    out.push('| Test file | Protects |', '| --- | --- |');
    for (const [f, ids] of [...byFile].sort()) out.push(`| \`${f}\` | ${[...new Set(ids)].join(', ')} |`);
    out.push('');
  }
  out.push('## By CI gate', '');
  if (!byGate.size) out.push('_None yet._', '');
  else {
    out.push('| Gate (ci.yml job) | Nodes |', '| --- | --- |');
    for (const [g, ids] of [...byGate].sort()) out.push(`| ${g} (\`${GATES[g]?.job ?? '?'}\`) | ${ids.join(', ')} |`);
    out.push('');
  }
  const doneNoTests = dv.order.filter((id) => dv.byId.get(id).status === 'done' && !(dv.byId.get(id).tests ?? []).length);
  if (doneNoTests.length) out.push('## Done without own tests (covered by children)', '', doneNoTests.join(', '), '');
  return out.join('\n');
}

export function generateProgressMd(tree, dv, src) {
  const out = [GENERATED_NOTE(src), '', '# Progress', ''];
  const leaves = tree.nodes.filter((n) => n.kind === 'leaf');
  const count = (list, s) => list.filter((n) => n.status === s).length;
  out.push('| Status | Leaves | All nodes |', '| --- | --- | --- |');
  for (const s of STATUSES) out.push(`| ${s} | ${count(leaves, s)} | ${count(tree.nodes, s)} |`);
  out.push(`| **total** | **${leaves.length}** | **${tree.nodes.length}** |`, '');
  const list = (title, pred) => {
    const ids = dv.order.filter((id) => pred(dv.byId.get(id)));
    out.push(`## ${title} (${ids.length})`, '');
    out.push(ids.length ? ids.map((id) => `- ${id} ${dv.byId.get(id).title}`).join('\n') : '_None._', '');
  };
  list('Needs a decision', (n) => n.status === 'needs-decision');
  list('Ready to start (dependencies done)', (n) => n.status === 'ready' && !dv.waitingOn.get(n.id).length);
  list('Ready but waiting on dependencies', (n) => n.status === 'ready' && dv.waitingOn.get(n.id).length);
  list('In progress', (n) => n.status === 'in-progress');
  list('Done', (n) => n.status === 'done');
  return out.join('\n');
}

export function generateViewerData(tree, dv) {
  const nodes = dv.order.map((id) => {
    const n = dv.byId.get(id);
    return {
      ...n,
      depth: dv.depth.get(id),
      children: dv.children.get(id),
      dependents: dv.dependents.get(id),
      waitingOn: dv.waitingOn.get(id),
      rollup: dv.rollup.get(id),
    };
  });
  const orphans = tree.nodes.filter((n) => !dv.depth.has(n.id)).map((n) => n.id);
  const data = { title: tree.title, statuses: STATUSES, nodes, orphans };
  return `// GENERATED by docs/finance/tools/tree.mjs. Do not edit.\nwindow.PROBLEM_TREE = ${JSON.stringify(data, null, 1)};\n`;
}

export function generateAll(tree, src) {
  const dv = derive(tree);
  return {
    'PROBLEM-TREE.md': generateProblemTreeMd(tree, dv, src),
    'TRACEABILITY.md': generateTraceabilityMd(tree, dv, src),
    'PROGRESS.md': generateProgressMd(tree, dv, src),
    'tree-data.js': generateViewerData(tree, dv),
  };
}

// ---------------------------------------------------------------------------------------------
// CLI

/**
 * Context for the invented example tree only (--example): its test files and decisions do not
 * exist, so file, CI and decision checks are satisfied by placeholders. Never used for the real tree.
 */
export function exampleContext(tree) {
  // Placeholder file content: every node ID and every registered case name.
  const ids = tree.nodes.flatMap((n) => [n.id, ...(n.tests ?? []).flatMap((t) => t.cases ?? [])]).join(' | ');
  return {
    repoRoot: REPO_ROOT,
    decisions: new Map(),
    historical: new Set(),
    ciYaml: Object.values(GATES).map((g) => `  ${g.job}:`).join('\n'),
    backendScripts: [],
    fileExists: () => true,
    readFile: () => ids,
  };
}

/**
 * Node IDs present in the previously generated viewer data but missing from the tree.
 * A node is never deleted (it is set to `dropped` with notes), so a missing ID means an editing
 * mistake. Returns [] when there is no previous data.
 */
export function findRemovedNodes(previousViewerData, tree) {
  if (!previousViewerData) return [];
  const previous = new Set([...previousViewerData.matchAll(/^\s*"id": "(ROOT|FIN-\d{4})"/gm)].map((m) => m[1]));
  const current = new Set(tree.nodes.map((n) => n.id));
  return [...previous].filter((id) => !current.has(id)).sort();
}

function parseArgs(argv) {
  const args = {
    cmd: argv[0],
    input: join(FINANCE_DIR, 'tree', 'problem-tree.json'),
    out: null,
    example: false,
    allowRemoval: false,
  };
  for (let i = 1; i < argv.length; i += 1) {
    if (argv[i] === '--input') args.input = resolve(argv[++i]);
    else if (argv[i] === '--out') args.out = resolve(argv[++i]);
    else if (argv[i] === '--example') args.example = true;
    else if (argv[i] === '--allow-removal') args.allowRemoval = true;
  }
  if (args.example) args.input = join(HERE, 'example-tree.json');
  args.out ??= join(dirname(args.input), 'generated');
  return args;
}

function main(argv) {
  const args = parseArgs(argv);
  if (!['build', 'check', 'validate'].includes(args.cmd)) {
    console.error('Usage: node docs/finance/tools/tree.mjs <build|check|validate> [--input tree.json] [--out dir]');
    return 2;
  }
  if (args.example && args.cmd === 'build' && !argv.includes('--out')) {
    console.error('--example needs --out <dir> outside the repository (the example must never overwrite the real generated files).');
    return 2;
  }
  const tree = loadJson(args.input);
  const { errors, warnings } = validate(tree, args.example ? exampleContext(tree) : defaultContext());
  for (const w of warnings) console.warn(`warning  ${w}`);
  if (errors.length) {
    for (const e of errors) console.error(`error    ${e}`);
    console.error(`\n${errors.length} error(s): the tree is not valid.`);
    return 1;
  }
  const src = relative(REPO_ROOT, args.input).replace(/\\/g, '/');
  console.log(`Valid: ${tree.nodes.length} node(s), ${warnings.length} warning(s).`);
  if (args.cmd === 'validate') return 0;
  const files = generateAll(tree, src);
  if (args.cmd === 'check') {
    const stale = Object.entries(files).filter(([name, content]) => {
      const p = join(args.out, name);
      return !existsSync(p) || readFileSync(p, 'utf8').replace(/\r\n/g, '\n') !== content;
    });
    if (stale.length) {
      console.error(`Generated files are out of date: ${stale.map(([n]) => n).join(', ')}. Run: node docs/finance/tools/tree.mjs build`);
      return 1;
    }
    console.log('Generated files are up to date.');
    return 0;
  }
  const previousData = join(args.out, 'tree-data.js');
  const removed = findRemovedNodes(existsSync(previousData) ? readFileSync(previousData, 'utf8') : '', tree);
  if (removed.length && !args.allowRemoval) {
    console.error(
      `error    node(s) missing compared with the last build: ${removed.join(', ')}.\n` +
        'Nodes are never deleted: restore them, or set status "dropped" with notes. ' +
        'Use --allow-removal only for a deliberate, reviewed removal.',
    );
    return 1;
  }
  mkdirSync(args.out, { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(join(args.out, name), content);
  console.log(`Generated ${Object.keys(files).length} file(s) in ${relative(REPO_ROOT, args.out).replace(/\\/g, '/')}`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}

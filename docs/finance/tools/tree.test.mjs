// Self-tests for the problem-tree validator and generators. Run: node --test docs/finance/tools
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  defaultContext,
  derive,
  exampleContext,
  findRemovedNodes,
  FINANCE_DIR,
  generateAll,
  loadJson,
  parseDecisions,
  validate,
} from './tree.mjs';

const REAL = join(FINANCE_DIR, 'tree', 'problem-tree.json');
const EXAMPLE = join(FINANCE_DIR, 'tools', 'example-tree.json');

/** A context where everything outside the tree is controlled by the test. */
function ctx(over = {}) {
  return {
    decisions: new Map([['D-001', 'approved'], ['D-002', 'proposed']]),
    historical: new Set(['H-001']),
    ciYaml: '  backend:\n  backend-db:\n      - run: npm run test:integration:finance\n  frontend:\n  client-frontend:\n  docker:\n',
    backendScripts: ['test:integration:finance'],
    fileExists: () => true,
    readFile: () => 'FIN-0001 case FIN-0002 case FIN-0003 case FIN-0004 case ROOT case FIN-0001 children together',
    ...over,
  };
}
const root = (o = {}) => ({ id: 'ROOT', kind: 'root', title: 'Root', status: 'proposed', parent: null, ...o });
const node = (id, kind, parent, o = {}) => ({ id, kind, title: id, status: 'proposed', parent, why: 'x', ...o });
const doneLeaf = (id, parent, o = {}) =>
  node(id, 'leaf', parent, {
    status: 'done',
    expected: 'e',
    verify: 'v',
    tests: [{ file: 'backend/src/x.unit.spec.ts', kind: 'unit', gate: 'backend', cases: [`${id} case`] }],
    ...o,
  });
const tree = (...nodes) => ({ schemaVersion: 1, title: 't', nodes });
const errorsOf = (t, c = ctx()) => validate(t, c).errors.join('\n');

test('the real tree is valid', () => {
  assert.deepEqual(validate(loadJson(REAL), defaultContext()).errors, []);
});

test('the real generated files are up to date', () => {
  const files = generateAll(loadJson(REAL), 'docs/finance/tree/problem-tree.json');
  for (const [name, content] of Object.entries(files)) {
    const onDisk = readFileSync(join(FINANCE_DIR, 'tree', 'generated', name), 'utf8').replace(/\r\n/g, '\n');
    assert.equal(onDisk, content, `${name} is stale: run node docs/finance/tools/tree.mjs build`);
  }
});

test('the example tree is valid with its placeholder context', () => {
  const t = loadJson(EXAMPLE);
  assert.deepEqual(validate(t, exampleContext(t)).errors, []);
});

test('structure: one root, known parents, kind rules, unique ids', () => {
  assert.match(errorsOf(tree(node('FIN-0001', 'area', 'ROOT'))), /exactly one root/);
  assert.match(errorsOf(tree(root(), node('FIN-0001', 'area', 'NOPE'))), /parent "NOPE" does not exist/);
  assert.match(errorsOf(tree(root(), node('FIN-0001', 'leaf', 'ROOT'))), /a leaf cannot be under a root/);
  assert.match(errorsOf(tree(root(), node('FIN-0001', 'area', 'ROOT'), node('FIN-0001', 'area', 'ROOT'))), /duplicate id/);
  assert.match(errorsOf(tree(root(), node('X-1', 'area', 'ROOT'))), /id must be ROOT or FIN-####/);
  assert.match(
    errorsOf(tree(root(), node('FIN-0001', 'area', 'ROOT'), node('FIN-0002', 'leaf', 'FIN-0001'), node('FIN-0003', 'leaf', 'FIN-0002'))),
    /cannot be under a leaf|a leaf cannot have children/,
  );
});

test('dependencies: must exist, no self, no ancestor, no cycle', () => {
  const area = node('FIN-0001', 'area', 'ROOT');
  assert.match(errorsOf(tree(root(), area, node('FIN-0002', 'leaf', 'FIN-0001', { dependsOn: ['FIN-0009'] }))), /unknown node "FIN-0009"/);
  assert.match(errorsOf(tree(root(), area, node('FIN-0002', 'leaf', 'FIN-0001', { dependsOn: ['FIN-0001'] }))), /own ancestor/);
  assert.match(
    errorsOf(
      tree(
        root(),
        area,
        node('FIN-0002', 'leaf', 'FIN-0001', { dependsOn: ['FIN-0003'] }),
        node('FIN-0003', 'leaf', 'FIN-0001', { dependsOn: ['FIN-0002'] }),
      ),
    ),
    /dependency cycle/,
  );
});

test('facts: an assumption can never be recorded as a requirement', () => {
  const area = node('FIN-0001', 'area', 'ROOT', { facts: [{ type: 'requirement', evidence: 'code', ref: 'a', text: 'x' }] });
  assert.match(errorsOf(tree(root(), area)), /requirement, so its evidence must be "owner"/);
  const cap = node('FIN-0001', 'area', 'ROOT', { facts: [{ type: 'capability', evidence: 'code', text: 'x' }] });
  assert.match(errorsOf(tree(root(), cap)), /needs a ref/);
});

test('decisions and historical anomalies must exist in their registers', () => {
  assert.match(errorsOf(tree(root(), node('FIN-0001', 'area', 'ROOT', { decisions: ['D-999'] }))), /D-999 is not in DECISIONS.md/);
  assert.match(errorsOf(tree(root(), node('FIN-0001', 'area', 'ROOT', { historicalRefs: ['H-999'] }))), /H-999 is not in HISTORICAL/);
});

test('status rules: needs-decision, ready and dropped', () => {
  const area = node('FIN-0001', 'area', 'ROOT');
  assert.match(errorsOf(tree(root(), area, node('FIN-0002', 'leaf', 'FIN-0001', { status: 'needs-decision' }))), /requires a question fact or a proposed decision/);
  assert.match(errorsOf(tree(root(), area, node('FIN-0002', 'leaf', 'FIN-0001', { status: 'ready' }))), /requires the expected behaviour/);
  assert.match(
    errorsOf(
      tree(root(), area, node('FIN-0002', 'leaf', 'FIN-0001', { status: 'ready', expected: 'e', verify: 'v', facts: [{ type: 'question', evidence: 'uncertain', text: '?' }] })),
    ),
    /not allowed while questions are open/,
  );
  assert.match(errorsOf(tree(root(), area, node('FIN-0002', 'leaf', 'FIN-0001', { status: 'dropped' }))), /dropped node needs notes/);
});

test('definition of done: a leaf needs permanent, traceable tests in CI', () => {
  const area = node('FIN-0001', 'area', 'ROOT');
  assert.equal(errorsOf(tree(root(), area, doneLeaf('FIN-0002', 'FIN-0001'))), '');
  assert.match(errorsOf(tree(root(), area, doneLeaf('FIN-0002', 'FIN-0001', { tests: [] }))), /no tests are listed/);
  assert.match(errorsOf(tree(root(), area, doneLeaf('FIN-0002', 'FIN-0001')), ctx({ fileExists: () => false })), /does not exist/);
  assert.match(errorsOf(tree(root(), area, doneLeaf('FIN-0002', 'FIN-0001')), ctx({ readFile: () => 'nothing' })), /must mention FIN-0002/);
  assert.match(
    errorsOf(tree(root(), area, doneLeaf('FIN-0002', 'FIN-0001', { tests: [{ file: 'frontend/src/a.ts', kind: 'unit', gate: 'backend', cases: ['c'] }] }))),
    /not a file the backend gate runs/,
  );
  assert.match(
    errorsOf(tree(root(), area, doneLeaf('FIN-0002', 'FIN-0001', { tests: [{ file: 'backend/src/a.ts', kind: 'integration', gate: 'backend-db', cases: ['c'] }] }))),
    /must name the test:integration/,
  );
  assert.match(
    errorsOf(tree(root(), area, doneLeaf('FIN-0002', 'FIN-0001', { tests: [{ file: 'backend/src/a.ts', kind: 'integration', gate: 'backend-db', script: 'test:integration:other', cases: ['c'] }] }))),
    /not in backend\/package.json[\s\S]*ci.yml does not run/,
  );
});

test('definition of done: dependencies done, decisions approved, no assumptions left', () => {
  const area = node('FIN-0001', 'area', 'ROOT');
  const open = node('FIN-0003', 'leaf', 'FIN-0001');
  assert.match(errorsOf(tree(root(), area, open, doneLeaf('FIN-0002', 'FIN-0001', { dependsOn: ['FIN-0003'] }))), /dependency FIN-0003 is proposed/);
  assert.match(errorsOf(tree(root(), area, doneLeaf('FIN-0002', 'FIN-0001', { decisions: ['D-002'] }))), /decision D-002 is proposed/);
  assert.match(
    errorsOf(tree(root(), area, doneLeaf('FIN-0002', 'FIN-0001', { facts: [{ type: 'assumption', evidence: 'uncertain', text: 'x' }] }))),
    /unconfirmed assumption/,
  );
});

test('definition of done: a parent needs its children done and its own integration tests', () => {
  const doneArea = node('FIN-0001', 'area', 'ROOT', { status: 'done' });
  assert.match(errorsOf(tree(root(), doneArea, doneLeaf('FIN-0002', 'FIN-0001'), node('FIN-0003', 'leaf', 'FIN-0001'))), /children are not: FIN-0003/);
  assert.match(
    errorsOf(tree(root(), doneArea, doneLeaf('FIN-0002', 'FIN-0001'), doneLeaf('FIN-0003', 'FIN-0001'))),
    /no integration tests are listed/,
  );
  const withIntegration = {
    ...doneArea,
    tests: [{ file: 'backend/src/area.unit.spec.ts', kind: 'unit', gate: 'backend', cases: ['FIN-0001 children together'] }],
  };
  assert.equal(errorsOf(tree(root(), withIntegration, doneLeaf('FIN-0002', 'FIN-0001'), doneLeaf('FIN-0003', 'FIN-0001'))), '');
});

test('derived data: waiting-on, dependents and roll-up', () => {
  const t = loadJson(EXAMPLE);
  const dv = derive(t);
  assert.deepEqual(dv.waitingOn.get('FIN-0005'), ['FIN-0003']);
  assert.deepEqual(dv.dependents.get('FIN-0002'), ['FIN-0003']);
  assert.equal(dv.rollup.get('ROOT').done, 1);
  assert.equal(dv.rollup.get('FIN-0004').ready, 1);
});

test('generators are deterministic and mention every node', () => {
  const t = loadJson(EXAMPLE);
  const a = generateAll(t, 'example');
  const b = generateAll(t, 'example');
  assert.deepEqual(a, b);
  for (const n of t.nodes) assert.ok(a['PROBLEM-TREE.md'].includes(n.id), n.id);
  assert.ok(a['TRACEABILITY.md'].includes('FIN-0002'));
  assert.ok(a['tree-data.js'].startsWith('// GENERATED'));
});

test('decision log parser reads ids and statuses', () => {
  const md = '## D-001 A\n- Status: approved\n\n## D-002 B\n- Status: proposed\n## Notes\n- Status: approved\n';
  assert.deepEqual([...parseDecisions(md)], [['D-001', 'approved'], ['D-002', 'proposed']]);
});

test('FIN-0008 a node missing compared with the last build is reported', () => {
  const t = loadJson(EXAMPLE);
  const previous = generateAll(t, 'example')['tree-data.js'];
  assert.deepEqual(findRemovedNodes(previous, t), []);
  const shrunk = { ...t, nodes: t.nodes.filter((n) => n.id !== 'FIN-0006' && n.id !== 'FIN-0003') };
  assert.deepEqual(findRemovedNodes(previous, shrunk), ['FIN-0003', 'FIN-0006']);
  assert.deepEqual(findRemovedNodes('', t), []);
});

test('FIN-0008 a registered test case missing from its file is reported', () => {
  const area = node('FIN-0001', 'area', 'ROOT', { status: 'done', tests: [] });
  const leaf = doneLeaf('FIN-0002', 'FIN-0001');
  const ok = errorsOf(tree(root(), area, leaf));
  assert.doesNotMatch(ok, /is not in the file/);
  const gone = errorsOf(tree(root(), area, leaf), ctx({ readFile: () => 'FIN-0002 something else' }));
  assert.match(gone, /test case "FIN-0002 case" is not in the file/);
});

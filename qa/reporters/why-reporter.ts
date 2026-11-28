import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import fs from 'node:fs';
import path from 'node:path';

/** Writes qa/reports/results.md + results.json: per test ID, status, WHY (expected vs actual), oracle, assumptions. */
export default class WhyReporter implements Reporter {
  private rows: any[] = [];
  onTestEnd(t: TestCase, r: TestResult) {
    const ann = (k: string) => t.annotations.filter((a) => a.type === k).map((a) => a.description);
    const id = /\[([A-Z0-9-]+)\]/.exec(t.title)?.[1] ?? '';
    const blocked = ann('blocked')[0] ?? (r.status === 'skipped' ? 'skipped' : '');
    const gate = /@blocking/.test(t.title) ? 'blocking' : 'non-blocking';
    const status = blocked ? 'BLOCKED' : r.status === 'passed' ? 'PASS' : r.status === 'skipped' ? 'N/A' : 'FAIL';
    this.rows.push({
      id, title: t.title.replace(/@\w+/g, '').trim(), project: t.parent.project()?.name, gate, status,
      expected: ann('expected')[0] ?? '', oracle: ann('oracle')[0] ?? '', assumptions: ann('assumption'),
      why: status === 'FAIL' ? (r.error?.message ?? '').split('\n').slice(0, 6).join(' | ') : blocked,
      ms: r.duration, file: path.basename(t.location.file),
    });
  }
  onEnd(_r: FullResult) {
    const dir = path.join(__dirname, '..', 'reports'); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(this.rows, null, 1));
    const c = (s: string, g?: string) => this.rows.filter((x) => x.status === s && (!g || x.gate === g)).length;
    const md = [
      '# QA run result', '',
      `PASS ${c('PASS')} · FAIL ${c('FAIL')} (blocking ${c('FAIL', 'blocking')}, non-blocking ${c('FAIL', 'non-blocking')}) · BLOCKED ${c('BLOCKED')} · N/A ${c('N/A')}`,
      `**Release gate:** ${c('FAIL', 'blocking') === 0 ? 'OPEN (no blocking failures)' : 'CLOSED (blocking failures)'}`, '',
      '| ID | Project | Gate | Status | Expected | Why (actual / reason) | Oracle | Assumptions |', '|---|---|---|---|---|---|---|---|',
      ...this.rows.map((x) => `| ${x.id} | ${x.project} | ${x.gate} | ${x.status} | ${x.expected} | ${String(x.why).replace(/\|/g, '/')} | ${x.oracle} | ${x.assumptions.join(', ')} |`),
    ];
    fs.writeFileSync(path.join(dir, 'results.md'), md.join('\n'));
  }
}

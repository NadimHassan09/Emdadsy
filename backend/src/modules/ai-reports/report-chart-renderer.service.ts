import { Injectable } from '@nestjs/common';
import sharp from 'sharp';

import { ReportingQueryResult } from './reporting-query/reporting-query.service';

export type ReportChartType = 'bar' | 'line' | 'pie' | 'none';

export interface ChartDirective {
  type: ReportChartType;
  title?: string;
  labelField?: string;
  valueField?: string;
}

export interface RenderedReportChart {
  type: Exclude<ReportChartType, 'none'>;
  title: string;
  svg: string;
  pngBuffer?: Buffer;
}

export const MAX_CHARTS_PER_SECTION = 4;

const PALETTE = [
  '#1B6B3A',
  '#2E8B57',
  '#0F766E',
  '#2563EB',
  '#D97706',
  '#DC2626',
  '#7C3AED',
  '#0891B2',
];

function escXml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function shortLabel(raw: string, maxLen = 18): string {
  const s = raw.trim() || '—';
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

function fmtNum(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/**
 * Generates deterministic, data-backed SVG (and optional PNG) charts strictly from
 * real ReportingQueryResult rows. Never invents numerical values.
 */
@Injectable()
export class ReportChartRendererService {
  /** Several charts for one dataset (pie, bar or line, in any mix). Charts that cannot be drawn are skipped. */
  async renderCharts(
    dataset: ReportingQueryResult,
    directives: ChartDirective[],
    includePng = false,
  ): Promise<RenderedReportChart[]> {
    const out: RenderedReportChart[] = [];
    for (const d of directives.slice(0, MAX_CHARTS_PER_SECTION)) {
      const c = await this.renderChart(dataset, d, includePng);
      if (c) out.push(c);
    }
    return out;
  }

  async renderChart(
    dataset: ReportingQueryResult,
    directive?: ChartDirective,
    includePng = false,
  ): Promise<RenderedReportChart | null> {
    if (!dataset.rows || dataset.rows.length < 2) return null;
    if (directive?.type === 'none') return null;

    const labelCol =
      (directive?.labelField && dataset.columns.find((c) => c.key === directive.labelField)) ||
      dataset.columns.find((c) => c.type === 'string' || c.type === 'date');
    const valueCol =
      (directive?.valueField && dataset.columns.find((c) => c.key === directive.valueField && c.type === 'number')) ||
      dataset.columns.find((c) => c.type === 'number');

    if (!labelCol || !valueCol) return null;

    // Aggregate duplicate labels cleanly in case of multi-column grouping
    // Amounts in different currencies are never added together: the currency joins the label.
    const splitByCurrency = Boolean(
      dataset.currencyColumn &&
        dataset.perCurrencyColumns?.includes(valueCol.key) &&
        labelCol.key !== dataset.currencyColumn,
    );
    const seriesMap = new Map<string, number>();
    for (const row of dataset.rows) {
      const base = String(row[labelCol.key] ?? '—');
      const lbl = splitByCurrency ? `${base} (${String(row[dataset.currencyColumn as string] ?? '—')})` : base;
      const num = Number(row[valueCol.key] ?? 0);
      if (!Number.isFinite(num)) continue;
      seriesMap.set(lbl, (seriesMap.get(lbl) ?? 0) + num);
    }

    const entries = Array.from(seriesMap.entries()).filter(([, v]) => Number.isFinite(v));
    if (entries.length < 2) return null;

    const currencies = splitByCurrency ? new Set(dataset.rows.map((r) => r[dataset.currencyColumn as string])).size : 1;
    let chartType: Exclude<ReportChartType, 'none'> = 'bar';
    if (currencies > 1) {
      // One line or one pie would join two currencies (D-184).
      chartType = 'bar';
    } else if (directive?.type === 'pie') {
      const allPositive = entries.every(([, v]) => v > 0);
      chartType = entries.length <= 7 && allPositive ? 'pie' : 'bar';
    } else if (directive?.type === 'line') {
      chartType = 'line';
    } else if (labelCol.type === 'date') {
      chartType = 'line';
    } else {
      chartType = 'bar';
    }

    const title = directive?.title?.trim() || `${valueCol.label} by ${labelCol.label}`;
    const bounded = chartType === 'pie' ? entries.slice(0, 7) : entries.slice(0, 12);

    const svg =
      chartType === 'pie'
        ? this.buildPieSvg(title, bounded)
        : chartType === 'line'
          ? this.buildLineSvg(title, bounded)
          : this.buildBarSvg(title, bounded);

    let pngBuffer: Buffer | undefined;
    if (includePng) {
      try {
        pngBuffer = await sharp(Buffer.from(svg)).png().toBuffer();
      } catch {
        pngBuffer = undefined;
      }
    }

    return { type: chartType, title, svg, pngBuffer };
  }

  private buildBarSvg(title: string, data: Array<[string, number]>): string {
    const w = 720;
    const h = 300;
    const pad = { top: 42, right: 24, bottom: 72, left: 64 };
    const innerW = w - pad.left - pad.right;
    const innerH = h - pad.top - pad.bottom;
    const maxVal = Math.max(...data.map(([, v]) => Math.max(0, v)), 1);
    const barGap = 10;
    const barW = Math.max(18, Math.floor((innerW - barGap * (data.length - 1)) / data.length));

    const gridLines = [0, 0.25, 0.5, 0.75, 1]
      .map((f) => {
        const y = pad.top + innerH * (1 - f);
        const val = fmtNum(maxVal * f);
        return `
          <line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${w - pad.right}" y2="${y.toFixed(1)}" stroke="#E2E8F0" stroke-width="1"/>
          <text x="${pad.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#64748B" font-family="sans-serif">${escXml(val)}</text>
        `;
      })
      .join('');

    const bars = data
      .map(([label, val], idx) => {
        const clamped = Math.max(0, val);
        const bh = (clamped / maxVal) * innerH;
        const x = pad.left + idx * (barW + barGap);
        const y = pad.top + innerH - bh;
        const color = PALETTE[idx % PALETTE.length];
        const cx = x + barW / 2;
        return `
          <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW}" height="${Math.max(2, bh).toFixed(1)}" rx="4" fill="${color}"/>
          <text x="${cx.toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="600" fill="#1E293B" font-family="sans-serif">${escXml(fmtNum(val))}</text>
          <text x="${cx.toFixed(1)}" y="${(h - pad.bottom + 18).toFixed(1)}" text-anchor="end" transform="rotate(-28 ${cx.toFixed(1)} ${(h - pad.bottom + 18).toFixed(1)})" font-size="10" fill="#334155" font-family="sans-serif">${escXml(shortLabel(label, 16))}</text>
        `;
      })
      .join('');

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <rect width="${w}" height="${h}" rx="8" fill="#FFFFFF" stroke="#E2E8F0"/>
      <text x="${pad.left}" y="26" font-size="13" font-weight="700" fill="#0F172A" font-family="sans-serif">${escXml(title)}</text>
      ${gridLines}
      ${bars}
    </svg>`;
  }

  private buildLineSvg(title: string, data: Array<[string, number]>): string {
    const w = 720;
    const h = 290;
    const pad = { top: 42, right: 28, bottom: 56, left: 64 };
    const innerW = w - pad.left - pad.right;
    const innerH = h - pad.top - pad.bottom;
    const maxVal = Math.max(...data.map(([, v]) => v), 1);
    const minVal = Math.min(...data.map(([, v]) => v), 0);
    const span = Math.max(maxVal - minVal, 1);

    const points = data.map(([label, val], idx) => {
      const x = pad.left + (data.length === 1 ? innerW / 2 : (idx / (data.length - 1)) * innerW);
      const y = pad.top + innerH - ((val - minVal) / span) * innerH;
      return { x, y, label, val };
    });

    const poly = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const area = `${pad.left},${pad.top + innerH} ${poly} ${points[points.length - 1].x.toFixed(1)},${pad.top + innerH}`;

    const gridLines = [0, 0.5, 1]
      .map((f) => {
        const y = pad.top + innerH * (1 - f);
        const val = fmtNum(minVal + span * f);
        return `
          <line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${w - pad.right}" y2="${y.toFixed(1)}" stroke="#E2E8F0" stroke-width="1"/>
          <text x="${pad.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#64748B" font-family="sans-serif">${escXml(val)}</text>
        `;
      })
      .join('');

    const dots = points
      .map(
        (p) => `
          <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4" fill="#1B6B3A" stroke="#FFFFFF" stroke-width="1.5"/>
          <text x="${p.x.toFixed(1)}" y="${(h - pad.bottom + 18).toFixed(1)}" text-anchor="middle" font-size="10" fill="#334155" font-family="sans-serif">${escXml(shortLabel(p.label, 12))}</text>
        `,
      )
      .join('');

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <rect width="${w}" height="${h}" rx="8" fill="#FFFFFF" stroke="#E2E8F0"/>
      <text x="${pad.left}" y="26" font-size="13" font-weight="700" fill="#0F172A" font-family="sans-serif">${escXml(title)}</text>
      ${gridLines}
      <polygon points="${area}" fill="#1B6B3A" fill-opacity="0.10"/>
      <polyline points="${poly}" fill="none" stroke="#1B6B3A" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
      ${dots}
    </svg>`;
  }

  private buildPieSvg(title: string, data: Array<[string, number]>): string {
    const w = 720;
    const h = 280;
    const cx = 175;
    const cy = 152;
    const r = 92;
    const total = data.reduce((s, [, v]) => s + v, 0) || 1;

    let angle = -Math.PI / 2;
    const slices = data
      .map(([label, val], idx) => {
        const frac = val / total;
        const sweep = frac * Math.PI * 2;
        const x1 = cx + r * Math.cos(angle);
        const y1 = cy + r * Math.sin(angle);
        const x2 = cx + r * Math.cos(angle + sweep);
        const y2 = cy + r * Math.sin(angle + sweep);
        const largeArc = sweep > Math.PI ? 1 : 0;
        const color = PALETTE[idx % PALETTE.length];
        angle += sweep;
        const ly = 64 + idx * 28;
        const pct = (frac * 100).toFixed(1);
        return `
          <path d="M ${cx} ${cy} L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z" fill="${color}" stroke="#FFFFFF" stroke-width="2"/>
          <rect x="330" y="${ly - 10}" width="12" height="12" rx="3" fill="${color}"/>
          <text x="350" y="${ly}" font-size="11" fill="#1E293B" font-family="sans-serif">${escXml(shortLabel(label, 28))} — ${escXml(fmtNum(val))} (${pct}%)</text>
        `;
      })
      .join('');

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <rect width="${w}" height="${h}" rx="8" fill="#FFFFFF" stroke="#E2E8F0"/>
      <text x="24" y="28" font-size="13" font-weight="700" fill="#0F172A" font-family="sans-serif">${escXml(title)}</text>
      ${slices}
      <circle cx="${cx}" cy="${cy}" r="42" fill="#FFFFFF"/>
    </svg>`;
  }
}

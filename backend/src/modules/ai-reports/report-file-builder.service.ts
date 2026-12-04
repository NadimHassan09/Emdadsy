import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import ExcelJS from 'exceljs';

import { sanitizeExcelText } from '../../common/utils/excel-export.util';
import { PdfService } from '../../pdf/pdf.service';
import { ReportOutputFormat } from './builtin-reports.catalog';
import { RenderedReportChart } from './report-chart-renderer.service';
import { ReportingQueryResult } from './reporting-query/reporting-query.service';

export interface StructuredReportContent {
  title: string;
  subtitle?: string;
  periodLabel?: string;
  executiveSummary: string;
  keyInsights: string[];
  recommendations: string[];
  isArabic?: boolean;
}

export interface GeneratedReportArtifact {
  fileName: string;
  filePath: string;
  fileSize: number;
  fileHash: string;
  mimeType: string;
  buffer: Buffer;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeFileSlug(title: string): string {
  const clean = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return clean || 'ai-report';
}

function escapeCsvCell(val: unknown): string {
  const str = val == null ? '' : String(val);
  const safe = sanitizeExcelText(str);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

@Injectable()
export class ReportFileBuilderService {
  constructor(
    private readonly pdf: PdfService,
    private readonly config: ConfigService,
  ) {}

  getStorageDir(): string {
    return (
      this.config.get<string>('AI_REPORT_STORAGE_DIR')?.trim() ||
      join(process.cwd(), 'storage', 'ai-reports')
    );
  }

  async buildAndSave(input: {
    runId: string;
    format: ReportOutputFormat;
    content: StructuredReportContent;
    dataset: ReportingQueryResult;
    chart: RenderedReportChart | null;
  }): Promise<GeneratedReportArtifact> {
    const slug = sanitizeFileSlug(input.content.title);
    const dateTag = new Date().toISOString().slice(0, 10);

    let buffer: Buffer;
    let ext: string;
    let mimeType: string;

    if (input.format === 'xlsx') {
      buffer = await this.buildXlsx(input.content, input.dataset, input.chart);
      ext = 'xlsx';
      mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    } else if (input.format === 'csv') {
      buffer = this.buildCsv(input.dataset);
      ext = 'csv';
      mimeType = 'text/csv; charset=utf-8';
    } else {
      buffer = await this.buildPdf(input.content, input.dataset, input.chart);
      ext = 'pdf';
      mimeType = 'application/pdf';
    }

    const fileName = `${slug}-${dateTag}.${ext}`;
    const dir = this.getStorageDir();
    await mkdir(dir, { recursive: true });
    const filePath = join(dir, `${input.runId}.${ext}`);
    await writeFile(filePath, buffer);

    const fileHash = createHash('sha256').update(buffer).digest('hex');

    return {
      fileName,
      filePath,
      fileSize: buffer.length,
      fileHash,
      mimeType,
      buffer,
    };
  }

  async readArtifact(filePath: string): Promise<Buffer> {
    return readFile(filePath);
  }

  async deleteArtifact(filePath: string | null | undefined): Promise<void> {
    if (!filePath) return;
    await rm(filePath, { force: true }).catch(() => undefined);
  }

  buildCsv(dataset: ReportingQueryResult): Buffer {
    const headers = dataset.columns.map((c) => escapeCsvCell(c.label)).join(',');
    const rows = dataset.rows.map((row) =>
      dataset.columns.map((c) => escapeCsvCell(row[c.key])).join(','),
    );
    const csv = '\uFEFF' + [headers, ...rows].join('\r\n');
    return Buffer.from(csv, 'utf8');
  }

  async buildXlsx(
    content: StructuredReportContent,
    dataset: ReportingQueryResult,
    chart: RenderedReportChart | null,
  ): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'EMDAD WMS AI Reports';
    wb.created = new Date();

    // Sheet 1: Executive Summary
    const summarySheet = wb.addWorksheet('Summary', {
      views: [{ rightToLeft: Boolean(content.isArabic) }],
    });
    summarySheet.columns = [
      { key: 'label', width: 28 },
      { key: 'value', width: 72 },
    ];

    const titleRow = summarySheet.addRow([sanitizeExcelText(content.title)]);
    titleRow.font = { bold: true, size: 16, color: { argb: 'FF1B6B3A' } };
    summarySheet.mergeCells('A1:B1');

    if (content.periodLabel) {
      const pRow = summarySheet.addRow(['Reporting Period', sanitizeExcelText(content.periodLabel)]);
      pRow.getCell(1).font = { bold: true };
    }
    summarySheet.addRow(['Generated At', new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC']);
    summarySheet.addRow(['Data Source', sanitizeExcelText(dataset.entityLabel)]);
    summarySheet.addRow([]);

    const kpiHeader = summarySheet.addRow(['Key Metric', 'Value']);
    kpiHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    kpiHeader.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B6B3A' } };
    });
    for (const stat of dataset.summaryStats) {
      const r = summarySheet.addRow([
        sanitizeExcelText(stat.label),
        typeof stat.value === 'number' ? stat.value : sanitizeExcelText(String(stat.value)),
      ]);
      if (typeof stat.value === 'number') {
        r.getCell(2).numFmt = '#,##0.##';
      }
    }

    summarySheet.addRow([]);
    const execHeader = summarySheet.addRow(['Executive Summary']);
    execHeader.font = { bold: true, size: 12, color: { argb: 'FF1B6B3A' } };
    const execBody = summarySheet.addRow([sanitizeExcelText(content.executiveSummary)]);
    execBody.getCell(1).alignment = { wrapText: true };
    summarySheet.mergeCells(`A${execBody.number}:B${execBody.number}`);

    if (content.keyInsights.length > 0) {
      summarySheet.addRow([]);
      const insHeader = summarySheet.addRow(['Key Insights']);
      insHeader.font = { bold: true, size: 12, color: { argb: 'FF1B6B3A' } };
      content.keyInsights.forEach((item, i) => {
        const r = summarySheet.addRow([`${i + 1}.`, sanitizeExcelText(item)]);
        r.getCell(2).alignment = { wrapText: true };
      });
    }

    if (content.recommendations.length > 0) {
      summarySheet.addRow([]);
      const recHeader = summarySheet.addRow(['Recommendations']);
      recHeader.font = { bold: true, size: 12, color: { argb: 'FF1B6B3A' } };
      content.recommendations.forEach((item, i) => {
        const r = summarySheet.addRow([`${i + 1}.`, sanitizeExcelText(item)]);
        r.getCell(2).alignment = { wrapText: true };
      });
    }

    if (chart?.pngBuffer) {
      const imgId = wb.addImage({ buffer: chart.pngBuffer as unknown as ExcelJS.Buffer, extension: 'png' });
      const anchorRow = summarySheet.rowCount + 2;
      summarySheet.addImage(imgId, {
        tl: { col: 0, row: anchorRow },
        ext: { width: 620, height: 260 },
      });
    }

    // Sheet 2: Report Data
    const dataSheet = wb.addWorksheet('Report Data', {
      views: [{ state: 'frozen', ySplit: 1, rightToLeft: Boolean(content.isArabic) }],
    });
    dataSheet.columns = dataset.columns.map((c) => ({
      header: sanitizeExcelText(c.label),
      key: c.key,
      width: Math.max(14, Math.min(34, c.label.length + 6)),
    }));

    const hdrRow = dataSheet.getRow(1);
    hdrRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    hdrRow.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B6B3A' } };
    });

    for (const row of dataset.rows) {
      const mapped: Record<string, string | number | boolean> = {};
      for (const col of dataset.columns) {
        const raw = row[col.key];
        if (col.type === 'number' && raw != null && Number.isFinite(Number(raw))) {
          mapped[col.key] = Number(raw);
        } else {
          mapped[col.key] = sanitizeExcelText(raw == null ? '' : String(raw));
        }
      }
      const added = dataSheet.addRow(mapped);
      dataset.columns.forEach((col, idx) => {
        if (col.type === 'number') {
          added.getCell(idx + 1).numFmt = '#,##0.##';
        }
      });
    }

    // Totals row for numeric columns
    if (dataset.rows.length > 0 && dataset.columns.some((c) => c.type === 'number')) {
      const totals: Record<string, string | number> = {};
      dataset.columns.forEach((col, idx) => {
        if (idx === 0) {
          totals[col.key] = 'Total';
        } else if (col.type === 'number') {
          const sum = dataset.rows.reduce((s, r) => s + (Number(r[col.key]) || 0), 0);
          totals[col.key] = Number(sum.toFixed(2));
        } else {
          totals[col.key] = '';
        }
      });
      const tRow = dataSheet.addRow(totals);
      tRow.font = { bold: true };
      tRow.eachCell((cell, colNum) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
        if (dataset.columns[colNum - 1]?.type === 'number') {
          cell.numFmt = '#,##0.##';
        }
      });
    }

    const out = await wb.xlsx.writeBuffer();
    return Buffer.from(out);
  }

  async buildPdf(
    content: StructuredReportContent,
    dataset: ReportingQueryResult,
    chart: RenderedReportChart | null,
  ): Promise<Buffer> {
    const dir = content.isArabic ? 'rtl' : 'ltr';
    const fontCss = this.pdf.fontFaceCss;
    const logo = this.pdf.logo;

    const kpiCardsHtml = dataset.summaryStats
      .map(
        (s) => `
        <div class="kpi">
          <div class="kpi-label">${escapeHtml(s.label)}</div>
          <div class="kpi-val">${escapeHtml(typeof s.value === 'number' ? s.value.toLocaleString() : String(s.value))}</div>
        </div>`,
      )
      .join('');

    const insightsHtml =
      content.keyInsights.length > 0
        ? `<div class="section">
            <h2>${content.isArabic ? 'أهم الملاحظات' : 'Key Insights'}</h2>
            <ul>${content.keyInsights.map((i) => `<li>${escapeHtml(i)}</li>`).join('')}</ul>
          </div>`
        : '';

    const recsHtml =
      content.recommendations.length > 0
        ? `<div class="section">
            <h2>${content.isArabic ? 'التوصيات' : 'Recommendations'}</h2>
            <ul>${content.recommendations.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ul>
          </div>`
        : '';

    const chartHtml = chart
      ? `<div class="section chart-wrap">${chart.svg}</div>`
      : '';

    const tableRowsHtml =
      dataset.rows.length > 0
        ? dataset.rows
            .map(
              (row) =>
                `<tr>${dataset.columns
                  .map((c) => {
                    const v = row[c.key];
                    const formatted =
                      c.type === 'number' && v != null && Number.isFinite(Number(v))
                        ? Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })
                        : String(v ?? '—');
                    return `<td class="${c.type === 'number' ? 'num' : ''}">${escapeHtml(formatted)}</td>`;
                  })
                  .join('')}</tr>`,
            )
            .join('')
        : `<tr><td colspan="${Math.max(1, dataset.columns.length)}" class="empty">${content.isArabic ? 'لا توجد بيانات مطابقة للفترة المحددة.' : 'No matching records found for the selected criteria.'}</td></tr>`;

    const html = `<!doctype html>
<html lang="${content.isArabic ? 'ar' : 'en'}" dir="${dir}">
<head>
  <meta charset="utf-8" />
  <style>
    ${fontCss}
    * { box-sizing: border-box; }
    body { font-family: 'Cairo', 'Liberation Sans', sans-serif; color: #0F172A; font-size: 11px; margin: 0; padding: 0; }
    .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #1B6B3A; padding-bottom: 12px; margin-bottom: 16px; }
    .brand { display: flex; align-items: center; gap: 10px; }
    .brand img { height: 34px; }
    .title { font-size: 18px; font-weight: 700; color: #1B6B3A; margin: 0; }
    .meta { font-size: 10px; color: #64748B; margin-top: 2px; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 8px; margin-bottom: 16px; }
    .kpi { border: 1px solid #E2E8F0; border-radius: 6px; padding: 8px 10px; background: #F8FAFC; }
    .kpi-label { font-size: 9px; text-transform: uppercase; color: #64748B; }
    .kpi-val { font-size: 15px; font-weight: 700; color: #0F172A; margin-top: 2px; }
    .section { margin-bottom: 14px; page-break-inside: avoid; }
    .section h2 { font-size: 13px; color: #1B6B3A; margin: 0 0 6px 0; border-bottom: 1px solid #E2E8F0; padding-bottom: 3px; }
    .summary-box { background: #F0FDF4; border: 1px solid #BBF7D0; border-radius: 6px; padding: 10px 12px; line-height: 1.5; }
    ul { margin: 4px 0; padding-inline-start: 18px; line-height: 1.5; }
    .chart-wrap svg { width: 100%; height: auto; display: block; }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 10px; }
    thead th { background: #1B6B3A; color: #FFFFFF; text-align: start; padding: 6px 8px; font-weight: 600; }
    tbody td { border-bottom: 1px solid #E2E8F0; padding: 5px 8px; }
    tbody tr:nth-child(even) { background: #F8FAFC; }
    td.num, th.num { text-align: end; font-variant-numeric: tabular-nums; }
    td.empty { text-align: center; padding: 16px; color: #64748B; }
  </style>
</head>
<body>
  <div class="header">
    <div class="brand">
      ${logo ? `<img src="${logo}" alt="EMDAD" />` : ''}
      <div>
        <h1 class="title">${escapeHtml(content.title)}</h1>
        <div class="meta">${escapeHtml(content.periodLabel || dataset.entityLabel)} · ${escapeHtml(new Date().toISOString().slice(0, 16).replace('T', ' '))} UTC</div>
      </div>
    </div>
  </div>

  <div class="kpis">${kpiCardsHtml}</div>

  <div class="section">
    <h2>${content.isArabic ? 'الملخص التنفيذي' : 'Executive Summary'}</h2>
    <div class="summary-box">${escapeHtml(content.executiveSummary)}</div>
  </div>

  ${chartHtml}
  ${insightsHtml}
  ${recsHtml}

  <div class="section">
    <h2>${content.isArabic ? 'البيانات التفصيلية' : 'Detailed Data'} (${dataset.rows.length}${dataset.truncated ? '+' : ''})</h2>
    <table>
      <thead>
        <tr>${dataset.columns.map((c) => `<th class="${c.type === 'number' ? 'num' : ''}">${escapeHtml(c.label)}</th>`).join('')}</tr>
      </thead>
      <tbody>${tableRowsHtml}</tbody>
    </table>
  </div>
</body>
</html>`;

    return this.pdf.renderHtml(html, {
      format: 'A4',
      landscape: dataset.columns.length >= 7,
    });
  }
}

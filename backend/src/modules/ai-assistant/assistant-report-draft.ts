import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { MAX_CHARTS_PER_SECTION } from '../ai-reports/report-chart-renderer.service';
import { entityDefForRole } from '../ai-reports/reporting-query/reporting-money';
import { validateReportingQuerySpec } from '../ai-reports/reporting-query/reporting-schema.allowlist';
import { stripPersonalData } from './assistant-text-safety';

export const MAX_REPORT_SECTIONS = 5;

const ChartSchema = z
  .object({
    type: z.enum(['pie', 'bar', 'line']),
    title: z.string().max(120).optional(),
    labelField: z.string().max(64).optional(),
    valueField: z.string().max(64).optional(),
  })
  .strict();

const SectionSchema = z
  .object({
    title: z.string().min(1).max(120),
    querySpec: z.unknown(),
    charts: z.array(ChartSchema).max(MAX_CHARTS_PER_SECTION).default([]),
  })
  .strict();

export const ReportDraftSchema = z
  .object({
    title: z.string().min(1).max(200),
    instructions: z.string().max(2000).default('Analyze the data and highlight key findings.'),
    language: z.enum(['en', 'ar']).default('en'),
    format: z.enum(['pdf', 'xlsx', 'csv']).default('pdf'),
    sections: z.array(SectionSchema).min(1).max(MAX_REPORT_SECTIONS),
  })
  .strict();

export interface AssistantReportDraft {
  title: string;
  instructions: string;
  language: 'en' | 'ar';
  format: 'pdf' | 'xlsx' | 'csv';
  sections: Array<{
    title: string;
    querySpec: unknown;
    charts: Array<{ type: 'pie' | 'bar' | 'line'; title?: string; labelField?: string; valueField?: string }>;
  }>;
}

/**
 * Checks a report the AI designed: every table goes through the same allowlist, PII blocklist and
 * role limits (money-hidden roles) as a normal report. Nothing is queried here.
 */
export function validateReportDraft(user: AuthPrincipal, raw: unknown): AssistantReportDraft {
  const parsed = ReportDraftSchema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new BadRequestException(`Invalid report design: ${first?.path.join('.') || 'design'} - ${first?.message ?? 'validation failed'}`);
  }
  const d = parsed.data;
  return {
    title: stripPersonalData(d.title),
    instructions: stripPersonalData(d.instructions),
    language: d.language,
    format: d.format,
    sections: d.sections.map((s) => {
      const { spec, entityDef } = validateReportingQuerySpec(s.querySpec);
      // Throws Forbidden when a money-hidden role names a money table or field.
      entityDefForRole(user.role, spec, entityDef);
      return { title: stripPersonalData(s.title), querySpec: spec, charts: s.charts };
    }),
  };
}

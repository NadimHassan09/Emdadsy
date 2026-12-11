import type { ReactNode } from 'react';

import type { CompanyListRow } from '../../api/companies';
import { adminMediaSrc } from '../../lib/admin-media';
import { StatusBadge } from '../StatusBadge';
import { tr } from '../../lib/ui-text';

function display(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  const s = String(v).trim();
  return s.length ? s : '—';
}

function prettyDate(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(d);
}

function CompanyDetailField({
  label,
  value,
}: {
  label: string;
  value: ReactNode;
}) {
  return (
    <div>
      <dt className="text-xs font-medium text-text-muted">{label}</dt>
      <dd className="mt-1.5 text-sm font-semibold text-text-strong">{value}</dd>
    </div>
  );
}

export function CompanyDetailsCard({ company }: { company: CompanyListRow }) {
  const summaryText = company.notes?.trim() ?? '';

  return (
    <section className="ed-card overflow-hidden p-6">
      <div className="flex items-start gap-4">
        {adminMediaSrc(company.logoUrl) ? (
          <img
            src={adminMediaSrc(company.logoUrl) ?? undefined}
            alt=""
            className="h-14 w-14 shrink-0 rounded-full object-cover ring-4 ring-surface-sunken"
          />
        ) : (
          <div
            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-surface-sunken text-text-muted"
            aria-hidden="true"
          >
            <i className="fa-solid fa-building text-xl" />
          </div>
        )}
        <div className="min-w-0 flex-1 pt-0.5">
          <h2 className="text-lg font-semibold leading-tight text-text-strong">{company.name}</h2>
          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-text-muted">
            {company.tradeName ? <span>{company.tradeName}</span> : null}
            {company.tradeName ? <span aria-hidden="true">·</span> : null}
            <span className="inline-flex">
              <StatusBadge status={company.status} />
            </span>
          </p>
        </div>
      </div>

      <h3 className="mt-6 text-sm font-semibold text-text-strong">{tr('Company information', 'معلومات الشركة')}</h3>
      <dl className="mt-4 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
        <CompanyDetailField label={tr('Contact email', 'البريد الإلكتروني للتواصل')} value={company.contactEmail} />
        <CompanyDetailField label={tr('Phone', 'الهاتف')} value={display(company.contactPhone)} />
        <CompanyDetailField label={tr('City', 'المدينة')} value={display(company.city)} />
        <CompanyDetailField label={tr('Country', 'الدولة')} value={display(company.country)} />
        <CompanyDetailField
          label={tr('Billing', 'الفوترة')}
          value={tr(`${company.billingCycle} · ${company.paymentTermsDays} days`, `${({ monthly: 'شهرية', weekly: 'أسبوعية', quarterly: 'ربع سنوية', yearly: 'سنوية', biweekly: 'كل أسبوعين' } as Record<string, string>)[company.billingCycle] ?? company.billingCycle} · ${company.paymentTermsDays} يوم`)}
        />
        <CompanyDetailField label={tr('Address', 'العنوان')} value={display(company.address)} />
      </dl>

      <h3 className="mt-6 text-sm font-semibold text-text-strong">{tr('Summary', 'الملخص')}</h3>
      <div className="mt-3 rounded-xl bg-surface-sunken px-4 py-3.5 text-sm leading-relaxed text-text-body">
        {summaryText || <span className="text-text-faint">{tr('No notes for this company.', 'لا توجد ملاحظات لهذه الشركة.')}</span>}
      </div>

      <p className="mt-4 text-xs text-text-muted">
        {tr('Created', 'أُنشئت')} {prettyDate(company.createdAt)} · {tr('Updated', 'حُدِّثت')} {prettyDate(company.updatedAt)}
      </p>
    </section>
  );
}

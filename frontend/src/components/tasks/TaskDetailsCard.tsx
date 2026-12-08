import type { ReactNode } from 'react';

import { useWmsTranslation } from '../../lib/ui-i18n';
import { StatusBadge } from '../StatusBadge';

export type TaskDetailField = {
  iconClass: string;
  label: string;
  value: ReactNode;
};

function TaskDetailFieldRow({ label, value }: TaskDetailField) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

export function TaskDetailsCard({
  taskTypeLabel,
  primaryTitle,
  subtitle,
  status,
  statusNode,
  fields,
  summary,
  summaryTitle: summaryTitleProp,
}: {
  /** Task type shown above the primary title (e.g. Receiving). */
  taskTypeLabel: string;
  primaryTitle: ReactNode;
  subtitle?: ReactNode;
  status?: string;
  statusNode?: ReactNode;
  iconClass?: string;
  fields: TaskDetailField[];
  summary?: ReactNode;
  summaryTitle?: string;
}) {
  const { t } = useWmsTranslation();
  const summaryTitle = summaryTitleProp ?? t(['Summary', 'الملخص']);
  const summaryText =
    typeof summary === 'string' ? summary.trim() : summary == null ? '' : null;

  return (
    <section className="ed-card ed-card-body ed-stack">
      <div className="min-w-0">
        <p className="ed-card-sub">{taskTypeLabel}</p>
        <h2 className="mt-1 text-lg font-semibold leading-tight text-text-strong">{primaryTitle}</h2>
        {(subtitle || status || statusNode) && (
          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-text-muted">
            {subtitle ? <span>{subtitle}</span> : null}
            {subtitle && (status || statusNode) ? <span aria-hidden="true">·</span> : null}
            {statusNode ?? (status ? <StatusBadge status={status} /> : null)}
          </p>
        )}
      </div>

      {fields.length > 0 ? (
        <div>
          <h3 className="ed-card-title mb-3">{t(['Task information', 'معلومات المهمة'])}</h3>
          <dl className="ed-facts">
            {fields.map((f) => (
              <TaskDetailFieldRow key={f.label} {...f} />
            ))}
          </dl>
        </div>
      ) : null}

      {summary != null ? (
        <div>
          <h3 className="ed-card-title mb-2">{summaryTitle}</h3>
          <div className="rounded-xl bg-surface-sunken px-4 py-3.5 text-sm leading-relaxed text-text-body">
            {summaryText !== null ? (
              summaryText || (
                <span className="text-text-faint">
                  {t(['No notes for this task.', 'لا توجد ملاحظات لهذه المهمة.'])}
                </span>
              )
            ) : (
              summary
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}

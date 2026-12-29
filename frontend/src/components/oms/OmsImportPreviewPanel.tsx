import type { ReactElement, ReactNode } from 'react';

import { Alert, Badge, Button } from '@ds';

import { bilingualPart } from '../../../../shared/lib/bilingual';
import {
  choicePrompt,
  correctionsNotice,
  importFieldLabel,
  pickedValue,
  possibleDuplicateText,
  previewStatusLabel,
  rowsLabel,
  type ImportChoiceField,
  type ImportPicks,
  type ImportPreview,
  type ImportPreviewStatus,
} from '../../../../shared/lib/order-import-preview';
import type { ImportUiLanguage } from '../../../../shared/lib/order-import-template';

const TONE: Record<ImportPreviewStatus, 'success' | 'warning' | 'danger'> = {
  ready: 'success',
  needs_choice: 'warning',
  error: 'danger',
};

const ADDRESS_FIELDS: readonly string[] = ['governorate', 'city', 'neighborhood'];

/** Server messages quote what was typed ("باريس"); keep each quoted part in its own direction. */
function isolateQuotes(text: string): ReactNode[] {
  return text
    .split(/("[^"]+")/g)
    .map((part, i) => (/^"[^"]+"$/.test(part) ? <bdi key={i}>{part}</bdi> : part));
}

type Props = {
  preview: ImportPreview;
  lang: ImportUiLanguage;
  picks: ImportPicks;
  busy: boolean;
  onPick: (row: number, field: ImportChoiceField, value: string) => void;
  onUndoPick: (row: number, field: ImportChoiceField) => void;
};

/** M2-04: every order of the client's uploaded file, before anything is created. */
export function OmsImportPreviewPanel({ preview, lang, picks, busy, onPick, onUndoPick }: Props): ReactElement {
  const t = (en: string, ar: string) => (lang === 'ar' ? ar : en);
  const notice = correctionsNotice(lang);
  const arrow = lang === 'ar' ? '←' : '→';

  return (
    <div className="space-y-3">
      {preview.valuesCorrected ? (
        <Alert variant="warning" title={notice.title} description={notice.body} />
      ) : null}
      <ul className="max-h-80 divide-y divide-border-subtle overflow-y-auto rounded-lg border border-border-subtle">
        {preview.orders.map((order) => {
          const multiRow = order.rowNumbers.length > 1;
          return (
            <li key={order.key} className="space-y-2 px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-text-strong">
                    <bdi>{order.orderRef ?? order.recipientName ?? '—'}</bdi>
                  </p>
                  <p className="text-xs text-text-muted">
                    {rowsLabel(order.rowNumbers, lang)}
                    {order.orderRef && order.recipientName ? (
                      <>
                        {' · '}
                        <bdi>{order.recipientName}</bdi>
                      </>
                    ) : null}
                  </p>
                </div>
                <Badge tone={TONE[order.status]} size="xs">
                  {previewStatusLabel(order.status, lang)}
                </Badge>
              </div>

              {order.problems.length > 0 ? (
                <ul className="space-y-1 text-xs text-status-danger-fg">
                  {order.problems.map((p, i) => {
                    const column = p.field ? importFieldLabel(p.field, lang) : t('Order', 'الطلب');
                    // "Recipient name: Recipient name is required." says the column twice.
                    const message = bilingualPart(p.message, lang === 'ar');
                    const named = message.toLowerCase().startsWith(column.toLowerCase());
                    const prefix = `${multiRow ? `${rowsLabel([p.rowNumber], lang)} · ` : ''}${named ? '' : `${column}:`}`;
                    return (
                      <li key={i}>
                        {prefix ? <span className="font-medium">{prefix}</span> : null} {isolateQuotes(message)}
                      </li>
                    );
                  })}
                </ul>
              ) : null}

              {order.choices.map((c) => (
                <div key={`${c.rowNumber}:${c.field}`} className="space-y-1.5">
                  <p className="text-xs text-text-body">{choicePrompt(c, lang)}</p>
                  <div className="flex flex-wrap gap-2">
                    {c.options.map((option) => (
                      <Button
                        key={option}
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => onPick(c.rowNumber, c.field, option)}
                      >
                        <bdi>{option}</bdi>
                      </Button>
                    ))}
                  </div>
                </div>
              ))}

              {order.warnings.map((w) => (
                <p key={w.code} className="text-xs text-status-warning-fg">
                  {possibleDuplicateText(w.orderNumbers, lang)}
                </p>
              ))}

              {order.corrections.length > 0 ? (
                <ul className="space-y-1 text-xs text-text-muted">
                  {order.corrections.map((c) => {
                    const field = c.field as ImportChoiceField;
                    const picked =
                      ADDRESS_FIELDS.includes(c.field) && pickedValue(picks, c.rowNumber, field) === c.to;
                    return (
                      <li key={`${c.rowNumber}:${c.field}`} className="flex flex-wrap items-center gap-x-2">
                        <span>
                          <span className="font-medium text-text-body">{importFieldLabel(c.field, lang)}:</span>{' '}
                          <bdi>{c.from}</bdi> {arrow} <bdi className="text-text-strong">{c.to}</bdi>
                        </span>
                        {picked ? (
                          <Button size="sm" variant="ghost" disabled={busy} onClick={() => onUndoPick(c.rowNumber, field)}>
                            {t('Change', 'تغيير')}
                          </Button>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

import { Alert } from '@ds';
import { StatusPill } from '@ds5';

import type { SettlementPart, SettlementRate } from '../../api/settlements';
import { rateText } from '../../lib/exchange-rate';
import { adminOwesText, SPECIAL_RATE_LABEL } from '../../lib/settlements';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { ltrText } from '../../../../shared/lib/money-text';

/**
 * D-173: before a settlement with SYP orders is issued, the person reads the rate and the amount it is issued with.
 * `changed`: the server refused because they are not the same any more; the new ones are shown.
 */
export function IssueSettlementModal({
  parts,
  rate,
  changed,
  pending,
  isArabic,
  onClose,
  onIssue,
}: {
  parts: SettlementPart[];
  rate: SettlementRate;
  changed: string | null;
  pending: boolean;
  isArabic: boolean;
  onClose: () => void;
  onIssue: () => void;
}) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  return (
    <Modal
      open
      onClose={onClose}
      title={t('Issue to the client', 'إصدار للعميل')}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {t('Cancel', 'إلغاء')}
          </Button>
          <Button data-testid="issue-confirm" disabled={pending} loading={pending} onClick={onIssue}>
            {t('Issue', 'إصدار')}
          </Button>
        </div>
      }
    >
      <div className="space-y-3 text-sm" data-testid="issue-window">
        {changed && <Alert variant="warning">{changed}</Alert>}
        <div>
          {t(`Exchange rate: ${rateText(rate.newSypPerUsd)} SYP for one dollar`, `سعر الصرف: ${ltrText(`${rateText(rate.newSypPerUsd)} SYP`)} لكل دولار`)}{' '}
          {rate.from === 'settlement' && <StatusPill tone="info" icon="badge-dollar">{t(SPECIAL_RATE_LABEL.en, SPECIAL_RATE_LABEL.ar)}</StatusPill>}
        </div>
        <div className="font-medium">
          {parts.map((p) => (
            <div key={p.currency} data-testid="issue-amount">
              {adminOwesText(p.adminAmount, p.whoOwes, isArabic, p.currency)}
            </div>
          ))}
        </div>
        <div className="text-text-muted">
          {t('After this the amount no longer follows the exchange rate.', 'بعد الإصدار لا يتغير المبلغ مع سعر الصرف.')}
        </div>
      </div>
    </Modal>
  );
}

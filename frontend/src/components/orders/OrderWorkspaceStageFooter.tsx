import type { ReactNode } from 'react';

import { Button } from '@ds5';
import { tr } from '../../lib/ui-text';

type Props = {
  onSavePlan?: () => void;
  savePlanLabel?: string;
  savePlanLoading?: boolean;
  savePlanDisabled?: boolean;
  onPrint?: () => void;
  printLabel?: string;
  printDisabled?: boolean;
  onConfirm?: () => void;
  confirmLabel?: string;
  confirmLoading?: boolean;
  confirmDisabled?: boolean;
  extra?: ReactNode;
};

export function OrderWorkspaceStageFooter({
  onSavePlan,
  savePlanLabel = tr('Save plan', 'حفظ الخطة'),
  savePlanLoading,
  savePlanDisabled,
  onPrint,
  printLabel = tr('Print', 'طباعة'),
  printDisabled,
  onConfirm,
  confirmLabel = tr('Confirm', 'تأكيد'),
  confirmLoading,
  confirmDisabled,
  extra,
}: Props) {
  return (
    <>
      {extra}
      {onSavePlan ? (
        <Button
          type="button"
          icon="file-pen"
          disabled={savePlanDisabled || savePlanLoading}
          onClick={onSavePlan}
        >
          {savePlanLabel}
        </Button>
      ) : null}
      {onPrint ? (
        <Button type="button" icon="printer" disabled={printDisabled} onClick={onPrint}>
          {printLabel}
        </Button>
      ) : null}
      {onConfirm ? (
        <Button
          type="button"
          variant="primary"
          icon="check"
          disabled={confirmDisabled || confirmLoading}
          onClick={onConfirm}
        >
          {confirmLabel}
        </Button>
      ) : null}
    </>
  );
}

import { Button } from '@ds';
import { tr } from '../lib/ui-text';

export function FilterActions({
  onApply,
  onReset,
  applyDisabled,
  loading,
  applyLabel = tr('Apply filters', 'تطبيق الفلاتر'),
  resetLabel = tr('Reset', 'إعادة ضبط'),
}: {
  onApply: () => void;
  onReset: () => void;
  applyDisabled?: boolean;
  loading?: boolean;
  applyLabel?: string;
  resetLabel?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-neutral-100 py-3 mt-1">
      <Button
        type="button"
        variant="primary"
        size="sm"
        onClick={onApply}
        disabled={applyDisabled || loading}
        loading={loading}
      >
        {applyLabel}
      </Button>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={onReset}
        disabled={loading}
      >
        {resetLabel}
      </Button>
    </div>
  );
}

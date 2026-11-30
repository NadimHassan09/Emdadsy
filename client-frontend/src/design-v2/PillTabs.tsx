import type { ReactElement, ReactNode } from 'react';

import { cn as cx } from '@ds';

export interface PillTabItem {
  id: string;
  label: string;
  badge?: ReactNode;
}

export function PillTabs({
  tabs,
  activeId,
  onSelect,
}: {
  tabs: PillTabItem[];
  activeId: string;
  onSelect: (id: string) => void;
}): ReactElement {
  return (
    <div className="flex gap-1 p-1 bg-surface-sunken rounded-xl w-fit">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => onSelect(t.id)}
          className={cx(
            'px-4 py-2 rounded-lg text-sm font-medium transition-all whitespace-nowrap',
            activeId === t.id
              ? 'bg-surface-panel text-text-strong shadow-sm'
              : 'text-text-muted hover:text-text-strong',
          )}
        >
          {t.label}
          {t.badge}
        </button>
      ))}
    </div>
  );
}

/**
 * ListPageHeader — list / catalog page title with FA icon chip and primary actions.
 * Emerald Client Portal recipe (shared list chrome).
 */

import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';

export interface ListPageHeaderProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  /** Font Awesome solid icon class without the `fa-solid` prefix, e.g. `fa-boxes-stacked`. */
  icon: string;
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
}

export function ListPageHeader({
  icon: _icon,
  title,
  subtitle,
  actions,
  className,
  ...rest
}: ListPageHeaderProps) {
  // Emdad v5 page head: title + one-line subtitle, actions on the end side; no icon chip.
  return (
    <div className={cn('ed-page-head', className)} {...rest}>
      <div className="min-w-0">
        <h1 className="ed-page-title">{title}</h1>
        {subtitle ? <p className="ed-page-sub">{subtitle}</p> : null}
      </div>
      {actions ? <div className="ed-page-actions">{actions}</div> : null}
    </div>
  );
}

/**
 * AppPageHeader — page title block below the Topbar (Client Portal hierarchy).
 */

import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';

interface AppPageHeaderProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  meta?: ReactNode;
  /** Optional Font Awesome icon class (e.g. `fa-boxes-stacked`). */
  icon?: string;
}

export function AppPageHeader({
  title,
  description,
  actions,
  meta,
  icon: _icon,
  className,
  ...rest
}: AppPageHeaderProps) {
  // Emdad v5 page head (no icon chip; the sidebar already names the page's area).
  return (
    <div className={cn('ed-page-head', className)} {...rest}>
      <div className="min-w-0">
        <h1 className="ed-page-title">{title}</h1>
        {description ? <p className="ed-page-sub">{description}</p> : null}
        {meta ? <div className="mt-2 flex flex-wrap items-center gap-2">{meta}</div> : null}
      </div>
      {actions ? <div className="ed-page-actions">{actions}</div> : null}
    </div>
  );
}

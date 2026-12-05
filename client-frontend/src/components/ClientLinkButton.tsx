import type { ReactElement, ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';

import { cn } from '@ds';

type ClientLinkButtonProps = Omit<LinkProps, 'className'> & {
  variant?: 'primary' | 'secondary';
  startIcon?: ReactNode;
  className?: string;
};

/**
 * A real link that looks exactly like the @ds `Button` (md size). Used where the action is a page
 * change that must stay an `<a>` (open in a new tab, Edit order, Printable view). Same classes as
 * `Button`; nothing new.
 */
export function ClientLinkButton({
  variant = 'secondary',
  startIcon,
  className,
  children,
  ...rest
}: ClientLinkButtonProps): ReactElement {
  return (
    <Link
      className={cn(
        'inline-flex h-8 select-none items-center justify-center gap-1.5 whitespace-nowrap px-3',
        'text-xs font-medium no-underline shadow-xs',
        'transition-colors duration-fast ease-standard',
        'focus-visible:outline-none focus-visible:shadow-focus',
        variant === 'primary'
          ? 'border border-cta bg-cta text-white hover:border-cta-hover hover:bg-cta-hover hover:text-white'
          : 'border border-border-strong bg-surface-panel text-text-strong hover:border-text-faint hover:bg-surface-hover',
        className,
      )}
      style={{ borderRadius: 'var(--radius-button)' }}
      {...rest}
    >
      {startIcon ? <span className="shrink-0" aria-hidden="true">{startIcon}</span> : null}
      <span>{children}</span>
    </Link>
  );
}

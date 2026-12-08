import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from './cn';
import { Spinner } from './Spinner';
import type { Size, Variant } from './types';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  /** Renders the loading spinner and disables the button. */
  loading?: boolean;
  /** Icon rendered before the label (in the inline-start position). */
  startIcon?: ReactNode;
  /** Icon rendered after the label (in the inline-end position). */
  endIcon?: ReactNode;
  /** Take full width of parent. */
  block?: boolean;
}

/** Emdad v5 button classes (shared/ds5/ds5.css): pill shape, one primary per view. */
const VARIANT_CLASS: Record<Variant, string> = {
  primary: 'ed-btn ed-btn-primary',
  secondary: 'ed-btn',
  subtle: 'ed-btn ed-btn-subtle',
  ghost: 'ed-btn ed-btn-ghost',
  danger: 'ed-btn ed-btn-danger',
};

const SIZE_CLASS: Record<Size, string | null> = {
  sm: 'ed-btn-sm',
  md: null,
  lg: 'ed-btn-lg',
};

/**
 * Button — primary interactive primitive.
 *
 * Variants follow the action-emphasis ladder (primary → secondary → subtle →
 * ghost → danger). The brand-green primary is reserved for the single most
 * important action on a page; use secondary or subtle for everything else.
 *
 * - Logical spacing (`ms-*` / `me-*`) keeps icons on the correct side in RTL.
 * - `loading` swaps the start icon for a spinner and disables the button.
 * - Touch target stays ≥ 32px (sm) but `md` and `lg` satisfy the 44/48 px
 *   tablet rule from Section G.2 of the spec.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      variant = 'primary',
      size = 'md',
      loading,
      disabled,
      startIcon,
      endIcon,
      block,
      className,
      children,
      type = 'button',
      ...rest
    },
    ref,
  ) {
    const isDisabled = disabled || loading;
    return (
      <button
        ref={ref}
        type={type}
        disabled={isDisabled}
        aria-busy={loading || undefined}
        className={cn(VARIANT_CLASS[variant], SIZE_CLASS[size], block && 'w-full', className)}
        {...rest}
      >
        {loading ? (
          <Spinner size={size === 'lg' ? 'md' : 'sm'} aria-hidden="true" />
        ) : startIcon ? (
          <span className="shrink-0" aria-hidden="true">{startIcon}</span>
        ) : null}
        {children !== undefined && children !== null && <span>{children}</span>}
        {endIcon && !loading ? (
          <span className="shrink-0" aria-hidden="true">{endIcon}</span>
        ) : null}
      </button>
    );
  },
);

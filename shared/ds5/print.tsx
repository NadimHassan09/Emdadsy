/**
 * Printable Emdad document (settlements): logo, title and number, the facts, the result, then the
 * statement tables. Styled by `.ed-doc` in ds5.css, which also hides the app shell when printing.
 */
import type { ReactNode } from 'react';

export function PrintDocument({
  isArabic,
  copyLabel,
  title,
  number,
  facts,
  result,
  resultTestId,
  footer,
  testId,
  className = '',
  children,
}: {
  isArabic: boolean;
  /** Which copy this is, e.g. "Client copy". */
  copyLabel?: string;
  title: string;
  number: string;
  facts: { label: string; value: ReactNode }[];
  result: ReactNode;
  resultTestId?: string;
  footer?: ReactNode;
  testId?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <article className={`ed-doc ${className}`} dir={isArabic ? 'rtl' : 'ltr'} data-testid={testId}>
      <header className="ed-doc-head">
        <img src="/brand/emdad-lockup-forest.svg" alt="EMDAD" className="ed-doc-logo" />
        <div className="ed-doc-title">
          <h1>
            {title} <span dir="ltr">{number}</span>
          </h1>
          {copyLabel ? <p>{copyLabel}</p> : null}
        </div>
      </header>
      <dl className="ed-doc-facts">
        {facts.map((f) => (
          <div key={f.label}>
            <dt>{f.label}</dt>
            <dd>{f.value}</dd>
          </div>
        ))}
      </dl>
      <p className="ed-doc-result" data-testid={resultTestId}>
        {result}
      </p>
      <div className="ed-doc-body">{children}</div>
      <footer className="ed-doc-foot">
        <span>{isArabic ? 'إمداد للخدمات اللوجستية والتخزين' : 'EMDAD Logistics & Warehousing'}</span>
        {footer}
      </footer>
    </article>
  );
}

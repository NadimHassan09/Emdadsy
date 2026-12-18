import { useState } from 'react';

import { tr } from '../../lib/ui-text';

/** Monospace wrapped block with a copy button. */
export function JsonBlock({ text, empty = '—' }: { text: string; empty?: string }) {
  const [copied, setCopied] = useState(false);
  if (!text) return <p className="text-xs text-text-muted">{empty}</p>;
  return (
    <div className="relative">
      <button
        type="button"
        className="ed-textbtn absolute end-2 top-2 text-xs"
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? tr('Copied', 'تم النسخ') : tr('Copy', 'نسخ')}
      </button>
      <pre
        dir="ltr"
        className="max-h-[28rem] overflow-auto whitespace-pre-wrap break-all rounded-lg border border-border bg-surface-card-muted p-3 pe-16 font-mono text-xs text-text-body"
      >
        {text}
      </pre>
    </div>
  );
}

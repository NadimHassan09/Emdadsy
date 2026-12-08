import { Fragment, type ReactNode } from 'react';

import { parseMarkdown, type InlineNode } from '../../lib/assistant-text';

function renderInline(nodes: InlineNode[]): ReactNode {
  return nodes.map((n, i) => {
    switch (n.kind) {
      case 'text':
        return <Fragment key={i}>{n.text}</Fragment>;
      case 'bold':
        return <strong key={i}>{renderInline(n.children)}</strong>;
      case 'italic':
        return <em key={i}>{renderInline(n.children)}</em>;
      case 'code':
        return (
          <code key={i} className="rounded bg-surface-card-muted px-1 font-mono text-[0.85em]">
            {n.text}
          </code>
        );
      case 'br':
        return <br key={i} />;
    }
  });
}

const HEADING_CLASS: Record<1 | 2 | 3, string> = {
  1: 'mt-2 mb-1 text-sm font-bold',
  2: 'mt-2 mb-1 text-sm font-bold',
  3: 'mt-1.5 mb-0.5 text-xs font-bold',
};

/**
 * Renders the assistant's simple Markdown as React elements. Text is always a text node, so HTML in a
 * reply is shown literally. Links are plain text. Every block has dir="auto" for mixed Arabic/English.
 */
export function AssistantMarkdown({ text }: { text: string }) {
  return (
    <div data-testid="assistant-markdown" className="space-y-1.5 break-words">
      {parseMarkdown(text).map((b, i) => {
        switch (b.kind) {
          case 'heading': {
            const Tag = b.level === 3 ? 'h4' : 'h3';
            return (
              <Tag key={i} dir="auto" className={HEADING_CLASS[b.level]}>
                {renderInline(b.inline)}
              </Tag>
            );
          }
          case 'paragraph':
            return (
              <p key={i} dir="auto">
                {b.lines.map((l, j) => (
                  <Fragment key={j}>
                    {j > 0 ? <br /> : null}
                    {renderInline(l)}
                  </Fragment>
                ))}
              </p>
            );
          case 'ul':
            return (
              <ul key={i} dir="auto" className="list-disc ps-5">
                {b.items.map((it, j) => (
                  <li key={j} dir="auto">
                    {renderInline(it)}
                  </li>
                ))}
              </ul>
            );
          case 'ol':
            return (
              <ol key={i} dir="auto" className="list-decimal ps-5">
                {b.items.map((it, j) => (
                  <li key={j} dir="auto">
                    {renderInline(it)}
                  </li>
                ))}
              </ol>
            );
          case 'table':
            return (
              <div key={i} className="overflow-x-auto">
                <table className="border-collapse text-xs">
                  <thead>
                    <tr>
                      {b.header.map((c, j) => (
                        <th
                          key={j}
                          dir="auto"
                          className="border border-border bg-surface-card-muted px-2 py-1 text-start font-semibold"
                        >
                          {renderInline(c)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((r, j) => (
                      <tr key={j}>
                        {r.map((c, k) => (
                          <td key={k} dir="auto" className="border border-border px-2 py-1 text-start">
                            {renderInline(c)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case 'code':
            return (
              <pre
                key={i}
                dir="auto"
                className="overflow-x-auto rounded bg-surface-card-muted p-2 font-mono text-xs whitespace-pre"
              >
                <code>{b.text}</code>
              </pre>
            );
          case 'hr':
            return <hr key={i} className="border-border" />;
        }
      })}
    </div>
  );
}

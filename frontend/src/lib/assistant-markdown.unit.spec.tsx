// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { AssistantMarkdown } from '../components/assistant/AssistantMarkdown';
import { parseMarkdown, stripLatex, userInitials } from './assistant-text';

afterEach(cleanup);

function view(text: string) {
  return render(<AssistantMarkdown text={text} />).container;
}

describe('AssistantMarkdown', () => {
  it('renders headings as small bold headings', () => {
    const c = view('# One\n## Two\n### Three');
    expect(c.querySelectorAll('h3')).toHaveLength(2);
    expect(c.querySelectorAll('h4')).toHaveLength(1);
    expect(c.textContent).not.toContain('#');
    expect(c.querySelector('h3')!.className).toContain('font-bold');
  });

  it('renders bold, italic and inline code', () => {
    const c = view('a **bold** and *it* and _it2_ and `x = 1`');
    expect(c.querySelector('strong')).toHaveTextContent('bold');
    expect(Array.from(c.querySelectorAll('em')).map((e) => e.textContent)).toEqual(['it', 'it2']);
    expect(c.querySelector('code')).toHaveTextContent('x = 1');
    expect(c.textContent).not.toMatch(/\*|`/);
  });

  it('renders unordered and ordered lists', () => {
    const c = view('- a\n* b\n• c\n\n1. x\n2) y');
    expect(c.querySelectorAll('ul li')).toHaveLength(3);
    expect(c.querySelectorAll('ol li')).toHaveLength(2);
  });

  it('renders a table with an Arabic cell, scrollable, cells auto direction', () => {
    const c = view('| الاسم | Total |\n| :--- | ---: |\n| أحمد | 5 USD |\n| Sara | **7** USD |');
    const t = c.querySelector('table')!;
    expect(t.parentElement!.className).toContain('overflow-x-auto');
    expect(t.querySelectorAll('th')).toHaveLength(2);
    expect(t.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(t.querySelectorAll('td')[0]).toHaveTextContent('أحمد');
    expect(t.querySelector('strong')).toHaveTextContent('7');
    for (const cell of Array.from(t.querySelectorAll('th,td'))) expect(cell).toHaveAttribute('dir', 'auto');
    expect(c.textContent).not.toContain('---');
  });

  it('renders a fenced code block as monospace pre without parsing inside', () => {
    const c = view('before\n```js\nconst a = **1**;\n- not a list\n```\nafter');
    const pre = c.querySelector('pre')!;
    expect(pre.textContent).toBe('const a = **1**;\n- not a list');
    expect(pre.className).toContain('font-mono');
    expect(c.querySelectorAll('li')).toHaveLength(0);
  });

  it('strips LaTeX delimiters but keeps money amounts', () => {
    expect(stripLatex('$$x^2$$ and \\(a+b\\) and \\[c\\] and $y$')).toBe('x^2 and a+b and c and y');
    expect(stripLatex('costs $5 and $10, or $5-$10')).toBe('costs $5 and $10, or $5-$10');
    const c = view('Total is $$a+b$$ then \\(c\\)');
    expect(c.textContent).toBe('Total is a+b then c');
  });

  it('shows <script> and HTML as literal text, creating no element', () => {
    const c = view('<script>alert(1)</script>\n<b>x</b> <img src=x onerror=alert(1)>');
    expect(c.querySelector('script')).toBeNull();
    expect(c.querySelector('img')).toBeNull();
    expect(c.querySelector('b')).toBeNull();
    expect(c.textContent).toContain('<script>alert(1)</script>');
  });

  it('renders links as plain text, not anchors', () => {
    const c = view('see [the docs](https://example.com) and https://x.test');
    expect(c.querySelector('a')).toBeNull();
    expect(c.textContent).toBe('see the docs and https://x.test');
  });

  it('gives every block dir="auto" and keeps line breaks and rules', () => {
    const c = view('## T\nline one\nسطر اثنان\n\n---\n\n- a\n\n1. b');
    const blocks = c.querySelectorAll('h3,h4,p,ul,ol,li,pre,th,td');
    expect(blocks.length).toBeGreaterThan(0);
    for (const b of Array.from(blocks)) expect(b).toHaveAttribute('dir', 'auto');
    expect(c.querySelector('p')!.querySelector('br')).not.toBeNull();
    expect(c.querySelector('hr')).not.toBeNull();
  });
});

describe('parseMarkdown and userInitials', () => {
  it('keeps unknown syntax as paragraphs', () => {
    expect(parseMarkdown('plain')).toEqual([{ kind: 'paragraph', lines: [[{ kind: 'text', text: 'plain' }]] }]);
    expect(parseMarkdown('')).toEqual([]);
  });
  it('builds initials from names and emails', () => {
    expect(userInitials('Nadim Hassan')).toBe('NH');
    expect(userInitials('أحمد علي')).toBe('أع');
    expect(userInitials('sara@example.com')).toBe('S');
    expect(userInitials('')).toBe('');
    expect(userInitials(null)).toBe('');
  });
});

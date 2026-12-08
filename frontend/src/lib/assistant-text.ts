export type AssistantBlock = { kind: 'text'; text: string } | { kind: 'list'; items: string[] };

const SEPARATOR_ROW = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function cleanInline(s: string): string {
  return s
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/`/g, '');
}

/** Turns leftover markdown into plain lines. Output is always shown as React text, never HTML. */
export function cleanAssistantText(raw: string): string {
  const out: string[] = [];
  for (const line of String(raw ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*```/.test(line)) continue;
    if (line.includes('|') && SEPARATOR_ROW.test(line)) continue;
    let l = line;
    if (/^\s*\|.*\|\s*$/.test(l)) {
      const cells = l
        .trim()
        .slice(1, -1)
        .split('|')
        .map((c) => cleanInline(c).trim())
        .filter(Boolean);
      out.push(cells.join(' · '));
      continue;
    }
    l = l.replace(/^\s{0,3}#{1,6}\s+/, '');
    out.push(cleanInline(l));
  }
  return out.join('\n');
}

/** Splits cleaned text into paragraphs/lines and "- " / "* " lists. */
export function parseAssistantText(raw: string): AssistantBlock[] {
  const blocks: AssistantBlock[] = [];
  let list: string[] | null = null;
  let text: string[] = [];
  const flushText = () => {
    if (text.length) blocks.push({ kind: 'text', text: text.join('\n') });
    text = [];
  };
  for (const line of cleanAssistantText(raw).split('\n')) {
    const m = /^\s*[-*]\s+(.*)$/.exec(line);
    if (m) {
      flushText();
      if (!list) {
        list = [];
        blocks.push({ kind: 'list', items: list });
      }
      list.push(m[1]);
    } else {
      list = null;
      text.push(line);
    }
  }
  flushText();
  return blocks;
}

// ───────────────────────────── Markdown (safe subset) ─────────────────────────────
// The assistant answers in simple Markdown. We parse it into plain data and the UI renders React
// elements/text nodes only. Nothing here ever produces HTML strings.

export type InlineNode =
  | { kind: 'text'; text: string }
  | { kind: 'bold'; children: InlineNode[] }
  | { kind: 'italic'; children: InlineNode[] }
  | { kind: 'code'; text: string }
  | { kind: 'br' };

export type MdBlock =
  | { kind: 'heading'; level: 1 | 2 | 3; inline: InlineNode[] }
  | { kind: 'paragraph'; lines: InlineNode[][] }
  | { kind: 'ul' | 'ol'; items: InlineNode[][] }
  | { kind: 'table'; header: InlineNode[][]; rows: InlineNode[][][] }
  | { kind: 'code'; text: string }
  | { kind: 'hr' };

/** Removes LaTeX delimiters, keeping the inner text. Money like "$5 and $10" is left alone. */
export function stripLatex(s: string): string {
  return s
    .replace(/\$\$([\s\S]+?)\$\$/g, '$1')
    .replace(/\\\[([\s\S]+?)\\\]/g, '$1')
    .replace(/\\\(([\s\S]+?)\\\)/g, '$1')
    .replace(/(?<![\w$])\$(?=[^\s$\d])([^$\n]*?[^\s$])\$(?!\d)/g, '$1');
}

const INLINE_RE =
  /`([^`\n]+)`|\*\*(?=\S)(.+?)(?<=\S)\*\*|__(?=\S)(.+?)(?<=\S)__|\*(?=[^\s*])(.+?)(?<=[^\s*])\*|(?<![\p{L}\p{N}])_(?=[^\s_])(.+?)(?<=[^\s_])_(?![\p{L}\p{N}])|!?\[([^\]\n]*)\]\(([^)\n]*)\)/gu;

export function parseInline(src: string): InlineNode[] {
  const out: InlineNode[] = [];
  const pushText = (t: string) => {
    if (!t) return;
    const parts = t.split('\n');
    parts.forEach((p, i) => {
      if (i > 0) out.push({ kind: 'br' });
      if (p) out.push({ kind: 'text', text: p });
    });
  };
  let last = 0;
  for (const m of src.matchAll(INLINE_RE)) {
    const idx = m.index ?? 0;
    pushText(src.slice(last, idx));
    last = idx + m[0].length;
    if (m[1] !== undefined) out.push({ kind: 'code', text: m[1] });
    else if (m[2] !== undefined) out.push({ kind: 'bold', children: parseInline(m[2]) });
    else if (m[3] !== undefined) out.push({ kind: 'bold', children: parseInline(m[3]) });
    else if (m[4] !== undefined) out.push({ kind: 'italic', children: parseInline(m[4]) });
    else if (m[5] !== undefined) out.push({ kind: 'italic', children: parseInline(m[5]) });
    else pushText(m[6] ?? ''); // links and images: keep only the visible text, never a link
  }
  pushText(src.slice(last));
  return out;
}

const FENCE = /^\s*```/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const UL = /^\s*[-*•]\s+(.*)$/;
const OL = /^\s*\d+[.)]\s+(.*)$/;

function splitRow(line: string): string[] {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|')) t = t.slice(0, -1);
  return t.split('|').map((c) => c.trim());
}

function isSeparator(line: string): boolean {
  return line.includes('-') && /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/.test(line);
}

function startsBlock(line: string, next: string | undefined): boolean {
  return (
    FENCE.test(line) ||
    HEADING.test(line) ||
    HR.test(line) ||
    UL.test(line) ||
    OL.test(line) ||
    (line.includes('|') && next !== undefined && isSeparator(next))
  );
}

/** Splits an assistant reply into Markdown blocks. Unknown syntax stays as literal text. */
export function parseMarkdown(raw: string): MdBlock[] {
  // LaTeX is removed outside code fences and inline code.
  const text = String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .split(/(```[\s\S]*?```|`[^`\n]*`)/)
    .map((seg, i) => (i % 2 === 1 ? seg : stripLatex(seg)))
    .join('');
  const lines = text.split('\n');
  const blocks: MdBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (FENCE.test(line)) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i])) body.push(lines[i++]);
      i++; // closing fence (or end of text)
      blocks.push({ kind: 'code', text: body.join('\n') });
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      blocks.push({ kind: 'heading', level: Math.min(h[1].length, 3) as 1 | 2 | 3, inline: parseInline(h[2]) });
      i++;
      continue;
    }
    if (HR.test(line)) {
      blocks.push({ kind: 'hr' });
      i++;
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && isSeparator(lines[i + 1])) {
      const header = splitRow(line).map(parseInline);
      i += 2;
      const rows: InlineNode[][][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const cells = splitRow(lines[i]).map(parseInline);
        while (cells.length < header.length) cells.push([]);
        rows.push(cells.slice(0, header.length));
        i++;
      }
      blocks.push({ kind: 'table', header, rows });
      continue;
    }
    const listKind = UL.test(line) ? 'ul' : OL.test(line) ? 'ol' : null;
    if (listKind) {
      const re = listKind === 'ul' ? UL : OL;
      const items: InlineNode[][] = [];
      while (i < lines.length && re.test(lines[i]) && !HR.test(lines[i])) {
        items.push(parseInline((re.exec(lines[i]) as RegExpExecArray)[1]));
        i++;
      }
      blocks.push({ kind: listKind, items });
      continue;
    }
    const para: InlineNode[][] = [];
    while (i < lines.length && lines[i].trim() && !(para.length > 0 && startsBlock(lines[i], lines[i + 1]))) {
      para.push(parseInline(lines[i]));
      i++;
    }
    blocks.push({ kind: 'paragraph', lines: para });
  }
  return blocks;
}

/** Up to two initials from a display name or email; empty when there is nothing usable. */
export function userInitials(name?: string | null): string {
  const base = (name ?? '').trim().split('@')[0];
  const words = base.split(/[\s._-]+/).filter(Boolean);
  if (!words.length) return '';
  const first = Array.from(words[0])[0] ?? '';
  const second = words.length > 1 ? (Array.from(words[words.length - 1])[0] ?? '') : '';
  return (first + second).toUpperCase();
}

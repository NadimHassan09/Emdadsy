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

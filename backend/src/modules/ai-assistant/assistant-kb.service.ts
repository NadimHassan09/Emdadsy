import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface KbPassage {
  /** File the passage comes from, relative to the knowledge-base folder. */
  source: string;
  heading: string;
  text: string;
  score: number;
}

/** Files that are not part of the user manual: instructions for authors, the file index and the developer system map. */
const NOT_MANUAL = new Set(['readme.md', 'index.md', 'system-map.md']);
const MAX_CHUNK_CHARS = 1200;
const CACHE_MS = 60_000;

const STOP = new Set(['the', 'and', 'for', 'how', 'what', 'can', 'does', 'with', 'this', 'that', 'are', 'you', 'من', 'في', 'على', 'هل', 'ما', 'كيف', 'عن', 'الي', 'او', 'هذا', 'هذه']);

/**
 * Arabic words carry the article and small spelling variants ("الشحن" / "شحن", "أعدل" / "اعدل").
 * Fold them so the question and the manual meet. Latin words are only lower-cased.
 */
export function normalizeToken(raw: string): string {
  let t = raw.toLowerCase();
  if (!/[؀-ۿ]/.test(t)) return t;
  t = t
    .replace(/[ً-ٰٟـ]/g, '') // diacritics, tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه');
  if (t.length > 4 && t.startsWith('وال')) t = t.slice(3);
  else if (t.length > 3 && t.startsWith('ال')) t = t.slice(2);
  return t;
}

function tokens(s: string): string[] {
  return (s.match(/[\p{L}\p{N}ً-ٰٟـ]+/gu) ?? [])
    .map(normalizeToken)
    .filter((t) => t.length >= 2 && !STOP.has(t));
}

interface Chunk {
  source: string;
  heading: string;
  text: string;
  textTokens: string[];
  headingTokens: string[];
}

/** Full-text search over the knowledge-base folder (`backend/assets/assistant-kb/`). Read-only. */
@Injectable()
export class AssistantKbService {
  private cache: { at: number; chunks: Chunk[] } | null = null;

  constructor(private readonly config: ConfigService) {}

  getKbDir(): string {
    const fromEnv = this.config.get<string>('ASSISTANT_KB_DIR')?.trim();
    if (fromEnv) return fromEnv;
    const candidates = [
      join(process.cwd(), 'assets', 'assistant-kb'),
      join(__dirname, '..', '..', '..', 'assets', 'assistant-kb'),
      join(__dirname, '..', '..', '..', '..', 'assets', 'assistant-kb'),
    ];
    return candidates.find((c) => existsSync(c)) ?? candidates[0];
  }

  private async load(): Promise<Chunk[]> {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.chunks;
    const dir = this.getKbDir();
    let names: string[] = [];
    try {
      names = (await readdir(dir)).filter((n) => n.toLowerCase().endsWith('.md') && !NOT_MANUAL.has(n.toLowerCase()));
    } catch {
      names = [];
    }
    const chunks: Chunk[] = [];
    for (const name of names.sort()) {
      const raw = await readFile(join(dir, name), 'utf8');
      let heading = name;
      let buf: string[] = [];
      const flush = () => {
        const body = buf.join('\n').trim();
        buf = [];
        if (!body) return;
        for (let i = 0; i < body.length; i += MAX_CHUNK_CHARS) {
          const text = body.slice(i, i + MAX_CHUNK_CHARS);
          chunks.push({ source: name, heading, text, textTokens: tokens(text), headingTokens: tokens(heading) });
        }
      };
      for (const line of raw.split(/\r?\n/)) {
        const h = line.match(/^#{1,3}\s+(.*)$/);
        if (h) {
          flush();
          heading = h[1].trim();
        } else {
          buf.push(line);
        }
      }
      flush();
    }
    this.cache = { at: Date.now(), chunks };
    return chunks;
  }

  async search(query: string, limit = 5): Promise<KbPassage[]> {
    const q = tokens(query.slice(0, 500));
    if (q.length === 0) return [];
    // Arabic files are `<area>.ar.md`: prefer the file written in the language of the question.
    const arabicQuery = /[؀-ۿ]/.test(query);
    const chunks = await this.load();
    const scored: KbPassage[] = [];
    for (const c of chunks) {
      let score = 0;
      for (const t of q) {
        score += c.textTokens.filter((x) => x === t).length;
        score += 3 * c.headingTokens.filter((x) => x === t).length;
      }
      if (score > 0 && c.source.toLowerCase().endsWith('.ar.md') === arabicQuery) score *= 1.5;
      if (score > 0) scored.push({ source: c.source, heading: c.heading, text: c.text, score });
    }
    return scored.sort((a, b) => b.score - a.score).slice(0, Math.min(Math.max(limit, 1), 8));
  }

  /** The written system map: pages, APIs, modules, files and decision numbers. Only the developer report reads it. */
  async readSystemMap(): Promise<string> {
    try {
      return await readFile(join(this.getKbDir(), 'system-map.md'), 'utf8');
    } catch {
      return '';
    }
  }
}

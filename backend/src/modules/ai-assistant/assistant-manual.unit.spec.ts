import { ConfigService } from '@nestjs/config';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AssistantKbService, normalizeToken } from './assistant-kb.service';

/**
 * PR 3: the manual itself. Every file is indexed, every area has both languages, the search finds the right
 * file, and nothing in the manual points to the hidden old money pages or carries personal data.
 */
const kb = new AssistantKbService({ get: () => undefined } as unknown as ConfigService);
const NOT_MANUAL = ['readme.md', 'index.md', 'system-map.md'];

async function manualFiles(): Promise<string[]> {
  const names = await readdir(kb.getKbDir());
  return names.filter((n) => n.toLowerCase().endsWith('.md') && !NOT_MANUAL.includes(n.toLowerCase())).sort();
}

function area(name: string): string {
  return name.replace(/\.ar\.md$/, '').replace(/\.md$/, '');
}

describe('manual files and index', () => {
  it('lists every manual file in the index and every index entry exists', async () => {
    const dir = kb.getKbDir();
    const index = await readFile(join(dir, 'index.md'), 'utf8');
    const listed = [...index.matchAll(/^- `([^`]+\.md)`:/gm)].map((m) => m[1]);
    const files = await manualFiles();
    expect([...listed].sort()).toEqual(files);
    const all = await readdir(dir);
    for (const l of listed) expect(all).toContain(l);
    expect(new Set(listed).size).toBe(listed.length);
  });

  it('gives every area an English and an Arabic file, each with a keywords line', async () => {
    const files = await manualFiles();
    const areas = new Set(files.map(area));
    expect(areas.size).toBeGreaterThanOrEqual(12);
    for (const a of areas) {
      expect(files).toContain(`${a}.md`);
      expect(files).toContain(`${a}.ar.md`);
    }
    for (const f of files) {
      const text = await readFile(join(kb.getKbDir(), f), 'utf8');
      expect(text).toMatch(f.endsWith('.ar.md') ? /الكلمات المفتاحية:/ : /Keywords:/);
      if (f.endsWith('.ar.md')) expect(text).toMatch(/[؀-ۿ]{3}/);
    }
  });
});

describe('search_manual finds the right file', () => {
  const cases: Array<[string, string]> = [
    ['how do I undo a cancellation', 'oms-orders.md'],
    ['what is COD', 'cod.md'],
    ['settlements', 'settlements.md'],
    ['who can see money', 'roles-and-access.md'],
    ['how do I edit the shipping fee price calculator', 'shipping.md'],
    ['كيف أعدل رسوم الشحن', 'shipping.ar.md'],
    ['ما هو COD', 'cod.ar.md'],
    ['كيف أتراجع عن إلغاء طلب', 'oms-orders.ar.md'],
    ['التسويات', 'settlements.ar.md'],
    ['where is the AI assistant chat bubble and who sees it', 'reports-and-ai.md'],
    ['محادثة المساعد الذكي الفقاعة أين تظهر', 'reports-and-ai.ar.md'],
    ['ماذا يرى العميل في البوابة', 'client-portal.ar.md'],
  ];
  it.each(cases)('"%s" -> %s', async (question, file) => {
    const hits = await kb.search(question);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].source).toBe(file);
  });

  it('folds the Arabic article and spelling variants, and leaves Latin words alone', () => {
    expect(normalizeToken('الشحن')).toBe(normalizeToken('شحن'));
    expect(normalizeToken('أعدل')).toBe(normalizeToken('اعدل'));
    expect(normalizeToken('COD')).toBe('cod');
  });

  it('does not search the index file', async () => {
    const hits = await kb.search('manual index keywords sync test');
    for (const h of hits) expect(h.source.toLowerCase()).not.toBe('index.md');
  });
});

describe('manual content rules', () => {
  it('never sends the reader to the hidden old billing, invoice or balance pages', async () => {
    const forbidden = [
      /\/billing/i,
      /\/finance\/(overview|accounts|transactions|cod|payouts|float|policies)/i,
      /billing\s+(page|menu)/i,
      /invoices?\s+(page|menu)/i,
      /go to (billing|invoices)/i,
      /open (billing|invoices)/i,
      /(افتح|اذهب إلى)\s+(الفوترة|الفواتير)/,
    ];
    for (const f of await manualFiles()) {
      const text = await readFile(join(kb.getKbDir(), f), 'utf8');
      for (const re of forbidden) expect({ f, hit: re.test(text) }).toEqual({ f, hit: false });
    }
  });

  it('holds no phone number and no email address', async () => {
    for (const f of [...(await manualFiles()), 'index.md', 'README.md']) {
      const text = await readFile(join(kb.getKbDir(), f), 'utf8');
      expect({ f, email: /[\w.+-]+@[\w-]+\.[\w.-]+/.test(text) }).toEqual({ f, email: false });
      // A phone number: 8+ digits, optionally with spaces, dashes, dots or a leading +.
      expect({ f, phone: /(\+?\d[\d\s().-]{7,}\d)/.test(text) }).toEqual({ f, phone: false });
    }
  });

  it('keeps the approved money and edit rules in both languages', async () => {
    const en = await readFile(join(kb.getKbDir(), 'oms-orders.md'), 'utf8');
    const ar = await readFile(join(kb.getKbDir(), 'oms-orders.ar.md'), 'utf8');
    expect(en).toMatch(/price, product and quantity can never be changed/i);
    expect(ar).toMatch(/لا يمكن تغيير السعر أو المنتج أو الكمية أبداً/);
    const cod = await readFile(join(kb.getKbDir(), 'cod.md'), 'utf8');
    // D-160, D-184: COD is in the order's currency, and no manual says "USD only" any more.
    expect(cod).toMatch(/never added together/);
    for (const f of await manualFiles()) {
      const text = await readFile(join(kb.getKbDir(), f), 'utf8');
      expect({ f, usdOnly: /USD only|amount is USD|بالدولار فقط|الأمريكي فقط/.test(text) }).toEqual({ f, usdOnly: false });
    }
    // A shop that asks for dollar prices or the COD fee is sent to its settlement.
    const portal = await readFile(join(kb.getKbDir(), 'client-portal.md'), 'utf8');
    expect(portal).toMatch(/The fees are on the settlement/);
    expect(await readFile(join(kb.getKbDir(), 'client-portal.ar.md'), 'utf8')).toMatch(/الرسوم موجودة في التسوية/);
    expect(cod).toMatch(/delivered orders only/);
    const ship = await readFile(join(kb.getKbDir(), 'shipping.md'), 'utf8');
    expect(ship).toMatch(/never changes the order status/i);
  });
});

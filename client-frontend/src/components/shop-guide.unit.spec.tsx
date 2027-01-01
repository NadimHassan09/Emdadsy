// @vitest-environment jsdom
/**
 * D-190 (user 2027-01-01): every shop user sees once what the change to new Syrian pounds means for them: first that
 * nothing is needed for what they have, then what to do with the API, with Excel and when adding orders by hand.
 * It opens when new orders are in SYP, not before: a shop that sends SYP too early is refused.
 */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const markSeen = vi.hoisted(() => vi.fn());
const currency = vi.hoisted(() => vi.fn());
const get = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());
vi.mock('../services/apiClient', () => ({ apiClient: { get, post }, setUnauthorizedHandler: vi.fn() }));

import { SHOP_GUIDE, SHOP_GUIDE_STEPS, shopApiPrompt, shouldShowShopGuide } from '../data/shop-guide';
import { fetchCurrentUser, login } from '../services/authService';
import { ShopGuideModal } from './ShopGuideModal';

const USER = { whatsNewSeen: null };
type User = { whatsNewSeen?: string | null } | null;

function show(user: User, isArabic = false) {
  const ui = (ar: boolean) => (
    <QueryClientProvider client={client}><ShopGuideModal user={user} isArabic={ar} onSeen={markSeen} /></QueryClientProvider>
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(ui(isArabic));
  return { switchLanguage: (ar: boolean) => view.rerender(ui(ar)) };
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const settle = () => new Promise((r) => setTimeout(r, 20));

beforeEach(() => {
  markSeen.mockReset().mockResolvedValue(undefined);
  // What the server really sends: the code of the database, not the 'SYP' that people read.
  currency.mockReset().mockResolvedValue('SYP_NEW');
  get.mockReset().mockImplementation(async (url: string) => {
    if (url !== '/money/order-currency') throw new Error(`unexpected ${url}`);
    return { data: { currency: await currency() } };
  });
});
afterEach(cleanup);

describe('who sees it, and when', () => {
  it('every user who has not seen it; not again once seen, and not before the account is known', () => {
    expect(shouldShowShopGuide(USER, 'SYP_NEW')).toBe(true);
    expect(shouldShowShopGuide({ whatsNewSeen: 'older' }, 'SYP_NEW')).toBe(true);
    expect(shouldShowShopGuide({ whatsNewSeen: SHOP_GUIDE.id }, 'SYP_NEW')).toBe(false);
    expect(shouldShowShopGuide(null, 'SYP_NEW')).toBe(false);
    expect(shouldShowShopGuide(USER, 'USD')).toBe(false);
    expect(shouldShowShopGuide(USER, undefined)).toBe(false);
    // An answer that does not say what was seen must not bring the guide back.
    expect(shouldShowShopGuide({}, 'SYP_NEW')).toBe(false);
  });

  it('not while new orders are still in dollars, and it stays unread for the day they change', async () => {
    currency.mockResolvedValue('USD');
    show(USER);
    await waitFor(() => expect(currency).toHaveBeenCalled());
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(markSeen).not.toHaveBeenCalled();
  });

  it('signing in and loading the page both keep what the account has seen', async () => {
    const row = { id: 'u', email: 'a@b.test', fullName: 'A', role: 'client_staff', companyId: 'c', companyName: 'S', whatsNewSeen: SHOP_GUIDE.id };
    post.mockResolvedValue({ data: { access_token: 't', user: row } });
    get.mockResolvedValue({ data: row });
    expect((await login('a@b.test', 'p')).whatsNewSeen).toBe(SHOP_GUIDE.id);
    expect((await fetchCurrentUser()).whatsNewSeen).toBe(SHOP_GUIDE.id);
  });

  it('is not shown, and nothing is asked, for someone who has seen it', async () => {
    show({ whatsNewSeen: SHOP_GUIDE.id });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(currency).not.toHaveBeenCalled();
  });

  it('is not shown while the currency is unknown: it could say the wrong thing', async () => {
    currency.mockRejectedValue(new Error('offline'));
    show(USER);
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(markSeen).not.toHaveBeenCalled();
  });
});

describe('going through it', () => {
  it('says first that nothing is needed, then API, Excel and by hand; the last screen closes and saves it', async () => {
    const { switchLanguage } = show(USER);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Page 1 of 4');
    expect(dialog).toHaveTextContent('You don’t need to do anything');
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    click('Next');
    expect(dialog).toHaveTextContent('"currency": "SYP"');
    click('Next');
    expect(dialog).toHaveTextContent('Excel');
    click('Back');
    expect(dialog).toHaveTextContent('Page 2 of 4');
    click('Next');
    click('Next');
    expect(dialog).toHaveTextContent('Page 4 of 4');
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    expect(markSeen).not.toHaveBeenCalled();
    click('Got it');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(markSeen).toHaveBeenCalledExactlyOnceWith(SHOP_GUIDE.id);
    switchLanguage(true);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a new screen starts at its heading, for the eye and for a screen reader', async () => {
    show(USER);
    await screen.findByRole('dialog');
    click('Next');
    await waitFor(() => expect(screen.getByRole('heading', { level: 3 })).toHaveFocus());
  });

  it('changing the language keeps the screen', async () => {
    const { switchLanguage } = show(USER);
    await screen.findByRole('dialog');
    click('Next');
    switchLanguage(true);
    expect(screen.getByRole('dialog')).toHaveTextContent('2 من 4');
  });

  it('the X closes and saves it; a click beside it does not; a failed save still closes it', async () => {
    markSeen.mockRejectedValue(new Error('offline'));
    show(USER);
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('presentation'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    click('Close');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(markSeen).toHaveBeenCalledTimes(1);
    await settle();
  });
});

describe('the text for the developer or the programming agent', () => {
  const body = (text: string) => JSON.parse(text.slice(text.indexOf('{\n'), text.indexOf('\n}') + 2));

  it.each([[false, 'Copy the text', 'Copied', 'English'], [true, 'نسخ النص', 'تم النسخ', 'Arabic']] as const)('one click copies all of it; it asks for answers in the language of the page (Arabic: %s)', async (ar, button, done, language) => {
    const write = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: write } });
    show(USER, ar);
    await screen.findByRole('dialog');
    click(ar ? 'التالي' : 'Next');
    click(button);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(done));
    expect(write).toHaveBeenCalledExactlyOnceWith(shopApiPrompt(language));
    expect(write.mock.calls[0][0]).toContain(`Talk to me in simple ${language}:`);
    vi.unstubAllGlobals();
  });

  it('when the browser refuses to copy, it says so, and the text is there to select', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn().mockRejectedValue(new Error('no')) } });
    show(USER);
    await screen.findByRole('dialog');
    click('Next');
    click('Copy the text');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Select the text'));
    expect(screen.getByRole('dialog')).toHaveTextContent('In which currency are the prices in my store');
    vi.unstubAllGlobals();
  });

  it('looks first, asks, changes, tests without sending, then sends one order', () => {
    const text = shopApiPrompt('Arabic');
    expect(body(text)).toMatchObject({ currency: 'SYP', paymentMethod: 'COD', lines: [{ quantity: 2, unitPrice: 1500 }] });
    const at = [1, 2, 3, 4, 5].map((n) => text.indexOf(`STEP ${n}`));
    expect(at.every((n) => n > 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
  });

  it('protects the money and the secret', () => {
    const text = shopApiPrompt('Arabic');
    for (const rule of [/Change nothing yet/, /wait for my answer/, /Never choose a rate yourself/, /45 dollars must not become 45 pounds/, /do not send the order/, /Ask me first, send only one/, /added some by hand/, /Never show the API secret/, /how to undo it/])
      expect(text).toMatch(rule);
    // Emdad never gives a shop an exchange rate.
    expect(text).not.toMatch(/(1|one) (USD|dollar) ?=/i);
  });

  it('is in English for every shop: only the example order has Arabic in it', () => {
    const text = shopApiPrompt('Arabic');
    const example = text.slice(text.indexOf('{\n'), text.indexOf('\n}') + 2);
    expect(text.replace(example, '')).not.toMatch(/[\u0600-\u06FF]/);
    // The Arabic page says so, because the reader copies a text that he may not understand.
    expect(SHOP_GUIDE_STEPS[1].points[0].ar).toMatch(/بالإنجليزية.*بالعربية/);
  });
});

describe('what it says', () => {
  it('both languages are complete and short, and show nothing a shop must not see', () => {
    expect(SHOP_GUIDE_STEPS.map((s) => s.key)).toEqual(['general', 'api', 'excel', 'hand']);
    for (const s of SHOP_GUIDE_STEPS) {
      expect(s.points.length).toBeLessThanOrEqual(4);
      for (const t of [s.title, s.lead, ...s.points]) {
        expect(t.ar).toMatch(/[\u0600-\u06FF]/);
        expect(t.en.trim()).not.toBe('');
        expect(t.en.length).toBeLessThanOrEqual(190);
      }
    }
    const everything = JSON.stringify([SHOP_GUIDE_STEPS, shopApiPrompt('Arabic')]);
    expect(everything).not.toMatch(/carrier|courier|provider|ناقل|شركة الشحن|شركات الشحن|بابل|صلة|babel|sila|joud|fatih/i);
    expect(everything).not.toMatch(/super admin|مدير النظام|profit|ربح|SYP_NEW|ل\.س/i);
    // The exchange rate is only named where the shop is asked for its own.
    expect(JSON.stringify(SHOP_GUIDE_STEPS)).not.toMatch(/exchange rate|سعر الصرف/i);
  });

  it('technical words stay on the API page', () => {
    const plain = JSON.stringify(SHOP_GUIDE_STEPS.filter((s) => s.key !== 'api'));
    expect(plain).not.toMatch(/API|currency|unitPrice|developer|المبرمج/);
  });

  it('names no AI product: a chat cannot open the code of a shop, and names go out of date', () => {
    expect(JSON.stringify([SHOP_GUIDE_STEPS, shopApiPrompt('Arabic')])).not.toMatch(/chatgpt|openai|claude|codex|gemini|copilot|cursor/i);
    expect(SHOP_GUIDE_STEPS[1].points[1].en).toMatch(/developer.*programming agent that can open your website’s code/);
    expect(shopApiPrompt('Arabic')).toContain("If you cannot open my store's code");
  });

  it('names the buttons as the pages do', () => {
    const excel = SHOP_GUIDE_STEPS[2].points[0];
    const modal = readFileSync(resolve(__dirname, 'ClientOrderImportModal.tsx'), 'utf8');
    const page = readFileSync(resolve(__dirname, '../pages/EcommerceOrdersPage.tsx'), 'utf8');
    expect(modal).toContain("t('Download template', 'تنزيل القالب')");
    expect(page).toContain("Import: 'استيراد'");
    for (const word of ['الطلبات الإلكترونية', 'استيراد', 'تنزيل القالب']) expect(excel.ar).toContain(word);
  });

  it('the browser flows close this guide, not an older one', () => {
    const helper = readFileSync(resolve(__dirname, '../../../frontend/e2e/flows/helpers/ui.ts'), 'utf8');
    expect(helper).toContain(`SHOP_GUIDE_ID = '${SHOP_GUIDE.id}'`);
  });

  it('the portal frame is rebuilt on a language change, so the window sits outside it', () => {
    const layout = readFileSync(resolve(__dirname, 'PortalLayout.tsx'), 'utf8');
    const frame = layout.slice(layout.indexOf('id="client-portal-root" key={language}'));
    expect(frame.indexOf('<ShopGuideModal')).toBeGreaterThan(frame.lastIndexOf('</div>'));
  });
});

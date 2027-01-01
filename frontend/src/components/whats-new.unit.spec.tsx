// @vitest-environment jsdom
/**
 * "What's new" (client request 2026-12-26): after an update everyone at Emdad sees once what changed.
 * It was for the owner alone until 2027-01-01 (user: "show it for everyone, not only Mr. Yusuf"). Closing it is saved on the account, and old news is not shown to anyone.
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const markSeen = vi.hoisted(() => vi.fn());
vi.mock('../api/auth', () => ({ AuthApi: { markWhatsNewSeen: markSeen } }));

import { WHATS_NEW, WHATS_NEW_DAYS, shouldShowWhatsNew, type WhatsNewNote } from '../data/whats-new';
import { WhatsNewModal } from './WhatsNewModal';

const NOTE: WhatsNewNote = {
  id: '2026-12-26-test',
  date: '2026-12-26',
  title: { ar: 'عنوان', en: 'Headline' },
  text: { ar: 'شرح', en: 'Explanation' },
  more: [{ title: { ar: 'بند', en: 'Item' }, text: { ar: 'تفصيل', en: 'Detail' } }],
  action: { label: { ar: 'افتح', en: 'Open it' }, to: '/orders/oms/new' },
};
const NOW = new Date('2026-12-27T09:00:00Z');
const OWNER = { id: 'owner', role: 'super_admin', whatsNewSeen: null };

function show(user: { id: string; role: string; whatsNewSeen?: string | null } | null, isArabic = false, note: WhatsNewNote | null = NOTE) {
  const ui = (ar: boolean) => (
    <MemoryRouter initialEntries={['/orders/oms']}>
      <WhatsNewModal user={user} isArabic={ar} note={note} now={NOW} />
      <Routes>
        <Route path="/orders/oms" element={<p>list page</p>} />
        <Route path="/orders/oms/new" element={<p>create page</p>} />
      </Routes>
    </MemoryRouter>
  );
  const view = render(ui(isArabic));
  return { switchLanguage: (ar: boolean) => view.rerender(ui(ar)) };
}

beforeEach(() => {
  markSeen.mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('who sees it', () => {
  it.each(['super_admin', 'wh_manager', 'wh_operator', 'finance', 'viewer'])('every account that has not seen it (%s)', (role) => {
    show({ id: 'anyone', role, whatsNewSeen: null });
    expect(screen.getByRole('dialog', { name: "What's new" })).toHaveTextContent('Headline');
  });

  it('the button to a page is only for those who can open that page', () => {
    const note = { ...NOTE, action: { label: NOTE.action!.label, to: '/settings/order-currency' } };
    show({ ...OWNER, role: 'wh_operator' }, false, note);
    expect(screen.queryByRole('button', { name: 'Open it' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Got it' })).toBeInTheDocument();
    cleanup();
    show(OWNER, false, note);
    expect(screen.getByRole('button', { name: 'Open it' })).toBeInTheDocument();
  });

  it('nobody before the account is loaded, and nobody when the update has no note', () => {
    show(null);
    show(OWNER, false, null);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('when it is shown', () => {
  it('not again once seen, but again for the next note', () => {
    expect(shouldShowWhatsNew(NOTE, { ...OWNER, whatsNewSeen: NOTE.id }, NOW)).toBe(false);
    expect(shouldShowWhatsNew(NOTE, { ...OWNER, whatsNewSeen: 'older-note' }, NOW)).toBe(true);
  });

  it('old news is not shown', () => {
    const day = (n: number) => new Date(Date.parse(`${NOTE.date}T00:00:00Z`) + n * 86_400_000);
    expect(shouldShowWhatsNew(NOTE, OWNER, day(WHATS_NEW_DAYS))).toBe(true);
    expect(shouldShowWhatsNew(NOTE, OWNER, day(WHATS_NEW_DAYS + 1))).toBe(false);
  });
});

describe('closing it', () => {
  it('"Got it" saves the note as seen and closes; changing the language does not bring it back', () => {
    const { switchLanguage } = show(OWNER);
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(markSeen).toHaveBeenCalledExactlyOnceWith(NOTE.id);
    expect(screen.queryByRole('dialog')).toBeNull();
    switchLanguage(true);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the X and Escape close it too', () => {
    show(OWNER);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();
    show(OWNER);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(markSeen).toHaveBeenCalledTimes(2);
  });

  it('a click beside the window does not lose the note', () => {
    show(OWNER);
    fireEvent.click(screen.getByRole('presentation'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(markSeen).not.toHaveBeenCalled();
  });

  it('the action opens its page and also counts as seen', () => {
    show(OWNER);
    fireEvent.click(screen.getByRole('button', { name: 'Open it' }));
    expect(screen.getByText('create page')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(markSeen).toHaveBeenCalledExactlyOnceWith(NOTE.id);
  });

  it('when saving fails it still closes', async () => {
    markSeen.mockRejectedValue(new Error('offline'));
    show(OWNER);
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    await waitFor(() => expect(markSeen).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('what it says', () => {
  it('the note of this release speaks to all staff, not to the owner alone', () => {
    const text = WHATS_NEW ? [WHATS_NEW.text, ...WHATS_NEW.more.map((m) => m.text)].map((t) => `${t.ar} ${t.en}`).join(' ') : '';
    expect(text).not.toMatch(/you decide|أنت من يحدد/i);
  });

  it('Arabic', () => {
    show(OWNER, true);
    const dialog = screen.getByRole('dialog', { name: 'الجديد في النظام' });
    for (const text of ['عنوان', 'شرح', 'بند', 'تفصيل', 'افتح', 'فهمت', '2026']) expect(dialog).toHaveTextContent(text);
  });

  it('the note of this release is complete: both languages, short, a real date and page', () => {
    if (!WHATS_NEW) return;
    expect(WHATS_NEW.id).toMatch(/^[a-z0-9-]{1,64}$/);
    expect(WHATS_NEW.id.startsWith(WHATS_NEW.date)).toBe(true);
    expect(Number.isNaN(Date.parse(WHATS_NEW.date))).toBe(false);
    expect(WHATS_NEW.more.length).toBeLessThanOrEqual(3);
    const texts = [WHATS_NEW.title, WHATS_NEW.text, ...WHATS_NEW.more.flatMap((m) => [m.title, m.text]), ...(WHATS_NEW.action ? [WHATS_NEW.action.label] : [])];
    for (const t of texts) {
      expect(t.ar).toMatch(/[\u0600-\u06FF]/);
      expect(t.en.trim()).not.toBe('');
    }
    if (WHATS_NEW.action) {
      const router = readFileSync(resolve(__dirname, '../router.tsx'), 'utf8');
      // A page is registered whole ('orders/oms/new'), or as a child inside its section ('settings' > 'order-currency').
      const [section, ...child] = WHATS_NEW.action.to.slice(1).split('/');
      const inSection = router.replace(/\r/g, '').split(`path: '${section}',\n`)[1]?.split(/\n {6}\}/)[0] ?? '';
      expect(router.includes(`path: '${WHATS_NEW.action.to.slice(1)}'`) || inSection.includes(`path: '${child.join('/')}'`)).toBe(true);
    }
  });

  it('the page frame is rebuilt on a language change, so the window sits outside it', () => {
    const layout = readFileSync(resolve(__dirname, 'Layout.tsx'), 'utf8');
    const frame = layout.slice(layout.indexOf('id="admin-root" key={language}'), layout.indexOf('function MainWithOptionalSectionNav'));
    expect(frame.indexOf('<WhatsNewModal')).toBeGreaterThan(frame.lastIndexOf('</div>'));
  });
});

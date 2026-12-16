// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ user: null as null | { id: string; role: string; fullName?: string } }));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ user: auth.user }) }));

const apiMock = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  listChats: vi.fn(),
  getChat: vi.fn(),
  confirmReport: vi.fn(),
  downloadRun: vi.fn(),
}));
vi.mock('../../api/assistant', () => ({
  AssistantApi: {
    sendMessage: apiMock.sendMessage,
    listChats: apiMock.listChats,
    getChat: apiMock.getChat,
    confirmReport: apiMock.confirmReport,
  },
}));
vi.mock('../../api/ai-reports', () => ({ AiReportsApi: { downloadRun: apiMock.downloadRun } }));

import { AssistantWidget } from './AssistantWidget';

function renderWidget(isArabic = false) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AssistantWidget isArabic={isArabic} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  Object.defineProperty(window, 'innerWidth', { value: 1200, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
  auth.user = { id: 'u1', role: 'super_admin' };
  Object.values(apiMock).forEach((m) => m.mockReset());
  apiMock.listChats.mockResolvedValue([]);
});
afterEach(cleanup);

describe('visibility', () => {
  it('is hidden when signed out, for viewer and for other roles', () => {
    auth.user = null;
    const a = renderWidget();
    expect(screen.queryByTestId('assistant-bubble')).toBeNull();
    a.unmount();
    for (const role of ['viewer', 'wh_operator', 'oms_readonly']) {
      auth.user = { id: 'u1', role };
      const r = renderWidget();
      expect(screen.queryByTestId('assistant-bubble')).toBeNull();
      expect(screen.queryByTestId('assistant-panel')).toBeNull();
      r.unmount();
    }
  });

  it('is shown for super_admin only', () => {
    auth.user = { id: 'u1', role: 'super_admin' };
    const r = renderWidget();
    expect(screen.getByTestId('assistant-bubble')).toBeInTheDocument();
    r.unmount();
    for (const role of ['wh_manager', 'finance', 'inventory_controller', 'viewer']) {
      auth.user = { id: 'u1', role };
      const x = renderWidget();
      expect(screen.queryByTestId('assistant-bubble')).toBeNull();
      x.unmount();
    }
  });
});

describe('position', () => {
  it('sits bottom-right in English and bottom-left in Arabic', () => {
    const en = renderWidget(false);
    expect(Number.parseInt(screen.getByTestId('assistant-bubble').style.left)).toBeGreaterThan(600);
    en.unmount();
    renderWidget(true);
    expect(Number.parseInt(screen.getByTestId('assistant-bubble').style.left)).toBe(16);
  });

  it('restores a saved position and mode', () => {
    window.localStorage.setItem(
      'assistant-widget:u1',
      JSON.stringify({ mode: 'open', position: { x: 200, y: 100 } }),
    );
    renderWidget();
    const panel = screen.getByTestId('assistant-panel');
    expect(panel.style.left).toBe('200px');
    expect(panel.style.top).toBe('100px');
  });
});

describe('tap versus drag', () => {
  it('a tap opens the widget', () => {
    renderWidget();
    const b = screen.getByTestId('assistant-bubble');
    fireEvent.pointerDown(b, { clientX: 500, clientY: 500, pointerId: 1 });
    fireEvent.pointerUp(b, { clientX: 501, clientY: 500, pointerId: 1 });
    expect(screen.getByTestId('assistant-panel')).toBeInTheDocument();
  });

  it('pointer-down alone does not open it', () => {
    renderWidget();
    fireEvent.pointerDown(screen.getByTestId('assistant-bubble'), { clientX: 5, clientY: 5, pointerId: 1 });
    expect(screen.queryByTestId('assistant-panel')).toBeNull();
  });

  it('a drag or scroll (pointer moved) does not open it, and moves the bubble', () => {
    renderWidget();
    const b = screen.getByTestId('assistant-bubble');
    const before = b.style.top;
    fireEvent.pointerDown(b, { clientX: 500, clientY: 500, pointerId: 1 });
    fireEvent.pointerMove(b, { clientX: 500, clientY: 420, pointerId: 1 });
    fireEvent.pointerUp(b, { clientX: 500, clientY: 420, pointerId: 1 });
    expect(screen.queryByTestId('assistant-panel')).toBeNull();
    expect(screen.getByTestId('assistant-bubble').style.top).not.toBe(before);
    expect(JSON.parse(window.localStorage.getItem('assistant-widget:u1')!).position).not.toBeNull();
  });

  it('a cancelled press (the browser took it as a scroll) does nothing', () => {
    renderWidget();
    const b = screen.getByTestId('assistant-bubble');
    fireEvent.pointerDown(b, { clientX: 500, clientY: 500, pointerId: 1 });
    fireEvent.pointerCancel(b, { clientX: 500, clientY: 500, pointerId: 1 });
    expect(screen.queryByTestId('assistant-panel')).toBeNull();
  });

  it('Escape minimises the open panel', () => {
    window.localStorage.setItem('assistant-widget:u1', JSON.stringify({ mode: 'open', position: null }));
    renderWidget();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByTestId('assistant-bubble')).toBeInTheDocument();
  });
});

describe('report drafts', () => {
  const draft = {
    title: 'Stock by warehouse',
    format: 'pdf',
    sections: [
      {
        title: 'Stock',
        querySpec: { entity: 'inventory', fields: ['sku', 'qty'] },
        charts: [{ type: 'bar' }],
      },
    ],
  };

  async function openWithDraft() {
    window.localStorage.setItem('assistant-widget:u1', JSON.stringify({ mode: 'open', position: null }));
    apiMock.sendMessage.mockResolvedValue({
      session: { id: 's1', messagesJson: [] },
      reply: 'Here is the design.',
      draftReport: draft,
    });
    renderWidget();
    fireEvent.change(screen.getByLabelText('Type your question...'), { target: { value: 'stock report' } });
    fireEvent.click(screen.getByLabelText('Send'));
    await screen.findByTestId('assistant-draft');
  }

  it('shows the summary and does not call confirm until the user presses Confirm', async () => {
    await openWithDraft();
    const card = screen.getByTestId('assistant-draft');
    expect(card).toHaveTextContent('Stock by warehouse');
    expect(card).toHaveTextContent('sku, qty');
    expect(card).toHaveTextContent('Charts: 1');
    expect(apiMock.sendMessage.mock.calls[0][0]).toMatchObject({ language: 'en', message: 'stock report' });
    expect(apiMock.confirmReport).not.toHaveBeenCalled();
    expect(apiMock.downloadRun).not.toHaveBeenCalled();
  });

  it('sends the chosen format on Confirm, then downloads the file', async () => {
    await openWithDraft();
    apiMock.confirmReport.mockResolvedValue({ id: 'run1', fileName: 'r.xlsx' });
    apiMock.downloadRun.mockResolvedValue(undefined);
    fireEvent.click(screen.getByLabelText('Excel'));
    fireEvent.click(screen.getByLabelText('Confirm and download'));
    await waitFor(() => expect(apiMock.downloadRun).toHaveBeenCalledWith('run1', 'r.xlsx'));
    expect(apiMock.confirmReport).toHaveBeenCalledTimes(1);
    expect(apiMock.confirmReport).toHaveBeenCalledWith('s1', { outputFormat: 'xlsx', language: 'en' });
  });

  it('shows a plain-words error when the message fails', async () => {
    window.localStorage.setItem('assistant-widget:u1', JSON.stringify({ mode: 'open', position: null }));
    apiMock.sendMessage.mockRejectedValue(new Error('boom'));
    renderWidget();
    fireEvent.change(screen.getByLabelText('Type your question...'), { target: { value: 'hi' } });
    fireEvent.click(screen.getByLabelText('Send'));
    expect(await screen.findByRole('alert')).toHaveTextContent('The message could not be sent');
  });

  it('sends Arabic as the language', async () => {
    window.localStorage.setItem('assistant-widget:u1', JSON.stringify({ mode: 'open', position: null }));
    apiMock.sendMessage.mockResolvedValue({ session: { id: 's1', messagesJson: [] }, reply: 'x', draftReport: null });
    renderWidget(true);
    fireEvent.change(screen.getByLabelText('اكتب سؤالك...'), { target: { value: 'مرحبا' } });
    fireEvent.click(screen.getByLabelText('إرسال'));
    await waitFor(() => expect(apiMock.sendMessage).toHaveBeenCalled());
    expect(apiMock.sendMessage.mock.calls[0][0].language).toBe('ar');
  });
});

// Owner 2026-12-16: on a phone the bubble covered the cards' action buttons. Phones have no bubble; the
// assistant opens from a top-bar icon as a full-screen sheet. Desktop keeps the bubble.
describe('on a phone', () => {
  const phone = () => {
    Object.defineProperty(window, 'innerWidth', { value: 375, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 812, configurable: true });
  };

  it('PH1 no floating bubble on a phone (desktop keeps it)', () => {
    phone();
    renderWidget();
    expect(screen.queryByTestId('assistant-bubble')).toBeNull();
    cleanup();
    Object.defineProperty(window, 'innerWidth', { value: 1200, configurable: true });
    renderWidget();
    expect(screen.getByTestId('assistant-bubble')).toBeInTheDocument();
  });

  it('PH2 the top-bar icon opens it as a full-screen sheet; Close puts it away', async () => {
    phone();
    renderWidget();
    const { openAssistant } = await import('../../lib/assistant-widget');
    act(() => openAssistant());
    const sheet = await screen.findByTestId('assistant-panel');
    expect(sheet).toHaveClass('ed-assist-sheet');
    expect(sheet).toHaveAttribute('aria-modal', 'true');
    expect(sheet.getAttribute('style')).toBeNull(); // no floating box size/position: CSS makes it full screen
    expect(document.body.style.overflow).toBe('hidden'); // the page behind does not scroll
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('assistant-panel')).toBeNull();
    expect(screen.queryByTestId('assistant-bubble')).toBeNull();
    expect(document.body.style.overflow).toBe('');
  });

  it('PH3 a phone never starts with the assistant open, even if it was left open', () => {
    phone();
    window.localStorage.setItem('assistant-widget:u1', JSON.stringify({ mode: 'open', position: null }));
    renderWidget();
    expect(screen.queryByTestId('assistant-panel')).toBeNull();
  });

  it('PH4 Arabic close label', async () => {
    phone();
    renderWidget(true);
    const { openAssistant } = await import('../../lib/assistant-widget');
    act(() => openAssistant());
    expect(await screen.findByRole('button', { name: 'إغلاق' })).toBeInTheDocument();
  });

  it('PH5 the admin top bar has the phone-only icon, for roles that may use the assistant', () => {
    const src = readFileSync(resolve(__dirname, '../Layout.tsx'), 'utf8');
    const icon = src.slice(src.indexOf('data-testid="assistant-topbar"') - 400, src.indexOf('data-testid="assistant-topbar"') + 300);
    expect(icon).toMatch(/canUseAssistant\(user\.role\)/);
    expect(icon).toMatch(/className="ed-mobile-only"/);
    expect(icon).toMatch(/onClick=\{openAssistant\}/);
    const css = readFileSync(resolve(__dirname, '../../../../shared/ds5/ds5-fixes.css'), 'utf8');
    expect(css).toMatch(/\.ed-assist\.ed-assist-sheet \{\s*inset: 0;/);
  });
});

describe('mounting', () => {
  it('the admin Layout mounts the widget exactly once', () => {
    const src = readFileSync(resolve(__dirname, '../Layout.tsx'), 'utf8');
    expect(src.match(/<AssistantWidget\b/g)).toHaveLength(1);
    expect(src).toMatch(/import \{ AssistantWidget \} from '\.\/assistant\/AssistantWidget'/);
  });
});

describe('assistant reply formatting', () => {
  async function sendAndWait(reply: string, waitFor_: () => HTMLElement) {
    window.localStorage.setItem('assistant-widget:u1', JSON.stringify({ mode: 'open', position: null }));
    apiMock.sendMessage.mockResolvedValue({ session: { id: 's1', messagesJson: [] }, reply, draftReport: null });
    renderWidget();
    fireEvent.change(screen.getByLabelText('Type your question...'), { target: { value: 'hi' } });
    fireEvent.click(screen.getByLabelText('Send'));
    await waitFor(() => expect(waitFor_()).toBeInTheDocument());
  }

  it('renders Markdown as real elements and shows HTML as literal text', async () => {
    await sendAndWait(
      '### Heading\n**Bold** text\n- first\n- second\n| a | b |\n|---|---|\n| 1 | 2 |\n<img src=x onerror=alert(1)>',
      () => screen.getByText('first'),
    );
    const panel = screen.getByTestId('assistant-panel');
    expect(panel.textContent).not.toMatch(/\*\*|###|\|---/);
    expect(panel.querySelectorAll('li')).toHaveLength(2);
    expect(panel.querySelector('h4')).toHaveTextContent('Heading');
    expect(panel.querySelector('strong')).toHaveTextContent('Bold');
    expect(panel.querySelectorAll('table td')).toHaveLength(2);
    expect(panel.querySelector('img')).toBeNull();
    expect(panel.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('shows the assistant avatar on assistant rows and initials on user rows', async () => {
    auth.user = { id: 'u1', role: 'super_admin', fullName: 'Nadim Hassan' };
    await sendAndWait('Hello there', () => screen.getByText('Hello there'));
    const user = screen.getByTestId('row-user');
    expect(user.querySelector('[data-testid="avatar-user"]')).toHaveTextContent('NH');
    const bot = screen.getByTestId('row-assistant');
    expect(bot.querySelector('[data-testid="avatar-assistant"] svg')).not.toBeNull();
    expect(bot.querySelector('[data-testid="avatar-user"]')).toBeNull();
  });

  it('falls back to a user icon when there is no name', async () => {
    await sendAndWait('Hello there', () => screen.getByText('Hello there'));
    expect(screen.getByTestId('avatar-user').querySelector('svg')).not.toBeNull();
  });

  it('is titled Emdad AI in English and إمداد الذكي in Arabic', () => {
    window.localStorage.setItem('assistant-widget:u1', JSON.stringify({ mode: 'open', position: null }));
    const en = renderWidget(false);
    expect(screen.getByRole('dialog', { name: 'Emdad AI' })).toBeInTheDocument();
    en.unmount();
    renderWidget(true);
    expect(screen.getByRole('dialog', { name: 'إمداد الذكي' })).toBeInTheDocument();
  });
});

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { Button, Icon, IconButton } from '@ds5';

import { useAuth } from '../../auth/AuthContext';
import { AiReportsApi, type ReportOutputFormat } from '../../api/ai-reports';
import {
  AssistantApi,
  type AssistantDraftReport,
  type AssistantSession,
  type AssistantTurn,
} from '../../api/assistant';
import { summarizeDraft } from '../../lib/assistant-draft';
import { userInitials } from '../../lib/assistant-text';
import { AssistantMarkdown } from './AssistantMarkdown';

export function assistantText(isArabic: boolean) {
  return isArabic
    ? {
        title: 'إمداد الذكي',
        subtitle: 'اسأل عن الطلبات أو المخزون أو التقارير',
        placeholder: 'اكتب سؤالك...',
        send: 'إرسال',
        newChat: 'محادثة جديدة',
        history: 'المحادثات السابقة',
        noHistory: 'لا توجد محادثات سابقة',
        thinking: 'جارٍ التفكير...',
        empty: 'اسألني عن النظام أو اطلب تقريرًا.',
        tables: 'الجداول',
        columns: 'الأعمدة',
        charts: 'الرسوم البيانية',
        format: 'الصيغة',
        confirm: 'تأكيد وتنزيل',
        confirming: 'جارٍ إنشاء الملف...',
        reportNote: 'لن يتم إنشاء أي ملف قبل التأكيد.',
        errSend: 'تعذّر إرسال الرسالة. حاول مرة أخرى.',
        errForbidden: 'ليست لديك صلاحية استخدام المساعد.',
        errConfirm: 'تعذّر إنشاء التقرير. حاول مرة أخرى.',
        errHistory: 'تعذّر تحميل المحادثات.',
      }
    : {
        title: 'Emdad AI',
        subtitle: 'Ask about orders, stock or reports',
        placeholder: 'Type your question...',
        send: 'Send',
        newChat: 'New chat',
        history: 'Previous chats',
        noHistory: 'No previous chats',
        thinking: 'Thinking...',
        empty: 'Ask me about the system, or ask for a report.',
        tables: 'Tables',
        columns: 'Columns',
        charts: 'Charts',
        format: 'Format',
        confirm: 'Confirm and download',
        confirming: 'Building the file...',
        reportNote: 'No file is created until you confirm.',
        errSend: 'The message could not be sent. Please try again.',
        errForbidden: 'You do not have access to the assistant.',
        errConfirm: 'The report could not be created. Please try again.',
        errHistory: 'Could not load your chats.',
      };
}

export function plainError(err: unknown, fallback: string, forbidden: string): string {
  const status = (err as { status?: number; response?: { status?: number } })?.status ??
    (err as { response?: { status?: number } })?.response?.status;
  if (status === 403) return forbidden;
  return fallback;
}

const FORMATS: ReportOutputFormat[] = ['pdf', 'xlsx', 'csv'];
const FORMAT_LABEL: Record<ReportOutputFormat, string> = { pdf: 'PDF', xlsx: 'Excel', csv: 'CSV' };

export function DraftCard({
  draft,
  sessionId,
  isArabic,
}: {
  draft: AssistantDraftReport;
  sessionId: string;
  isArabic: boolean;
}) {
  const tx = assistantText(isArabic);
  const summary = summarizeDraft(draft);
  const [format, setFormat] = useState<ReportOutputFormat>(draft.format ?? 'pdf');
  const [error, setError] = useState<string | null>(null);
  const confirm = useMutation({
    mutationFn: async () => {
      const run = await AssistantApi.confirmReport(sessionId, {
        outputFormat: format,
        language: isArabic ? 'ar' : 'en',
      });
      await AiReportsApi.downloadRun(run.id, run.fileName ?? undefined);
    },
    onSuccess: () => setError(null),
    onError: (e) => setError(plainError(e, tx.errConfirm, tx.errForbidden)),
  });

  return (
    <div className="ed-assist-draft" data-testid="assistant-draft">
      <b>{summary.title}</b>
      <div>
        {tx.tables}: {summary.tables.length}
        {summary.tables.map((t, i) => (
          <div key={i} style={{ paddingInlineStart: 8 }}>
            {t.title}
            {t.columns.length ? ` — ${tx.columns}: ${t.columns.join(', ')}` : ''}
          </div>
        ))}
        <div>
          {tx.charts}: {summary.chartCount}
        </div>
      </div>
      <div className="ed-assist-formats" role="radiogroup" aria-label={tx.format}>
        {FORMATS.map((f) => (
          <label key={f}>
            <input
              type="radio"
              name={`assistant-format-${sessionId}`}
              value={f}
              checked={format === f}
              onChange={() => setFormat(f)}
            />
            {FORMAT_LABEL[f]}
          </label>
        ))}
      </div>
      <p>{tx.reportNote}</p>
      {error ? (
        <div role="alert" className="ed-assist-error">
          {error}
        </div>
      ) : null}
      <div>
        <Button
          size="sm"
          variant="primary"
          icon="download"
          disabled={confirm.isPending}
          aria-busy={confirm.isPending}
          onClick={() => confirm.mutate()}
          aria-label={tx.confirm}
        >
          {confirm.isPending ? tx.confirming : tx.confirm}
        </Button>
      </div>
    </div>
  );
}

function Avatar({ role, initials }: { role: 'user' | 'assistant'; initials: string }) {
  return (
    <span
      data-testid={role === 'user' ? 'avatar-user' : 'avatar-assistant'}
      data-role={role}
      aria-hidden="true"
      className="ed-assist-avatar"
    >
      {role === 'assistant' ? <Icon name="sparkles" /> : initials ? initials : <Icon name="user" />}
    </span>
  );
}

function Thinking({ label }: { label: string }) {
  return (
    <div className="ed-assist-status" role="status">
      <span className="ed-assist-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      {label}
    </div>
  );
}

type ChatItem = AssistantTurn & { draft?: AssistantDraftReport | null };

export function AssistantChatPanel({ isArabic }: { isArabic: boolean }) {
  const tx = assistantText(isArabic);
  const qc = useQueryClient();
  const { user } = useAuth();
  const initials = userInitials(user?.fullName || user?.email);
  const [sessionId, setSessionId] = useState<string | undefined>();
  const [items, setItems] = useState<ChatItem[]>([]);
  const [draft, setDraft] = useState<AssistantDraftReport | null>(null);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  const history = useQuery({
    queryKey: ['assistant', 'chats'],
    queryFn: AssistantApi.listChats,
    enabled: showHistory,
  });

  const send = useMutation({
    mutationFn: (message: string) =>
      AssistantApi.sendMessage({ sessionId, message, language: isArabic ? 'ar' : 'en' }),
    onSuccess: (res) => {
      setSessionId(res.session.id);
      setItems((prev) => [...prev, { role: 'assistant', content: res.reply }]);
      setDraft(res.draftReport ?? null);
      setError(null);
      void qc.invalidateQueries({ queryKey: ['assistant', 'chats'] });
    },
    onError: (e) => setError(plainError(e, tx.errSend, tx.errForbidden)),
  });

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [items, send.isPending]);

  const submit = () => {
    const text = input.trim();
    if (!text || send.isPending) return;
    setItems((prev) => [...prev, { role: 'user', content: text }]);
    setInput('');
    setError(null);
    send.mutate(text);
  };

  const newChat = () => {
    setSessionId(undefined);
    setItems([]);
    setDraft(null);
    setError(null);
    setShowHistory(false);
  };

  const openChat = async (id: string) => {
    try {
      const s: AssistantSession = await AssistantApi.getChat(id);
      setSessionId(s.id);
      setItems((s.messagesJson ?? []).map((m) => ({ role: m.role, content: m.content })));
      setDraft(s.draftReportJson ?? null);
      setError(null);
      setShowHistory(false);
    } catch (e) {
      setError(plainError(e, tx.errHistory, tx.errForbidden));
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }} dir={isArabic ? 'rtl' : 'ltr'}>
      <div className="ed-assist-tools">
        <Button size="sm" icon="plus" onClick={newChat} aria-label={tx.newChat}>
          {tx.newChat}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          icon="clock"
          onClick={() => setShowHistory((v) => !v)}
          aria-label={tx.history}
          aria-expanded={showHistory}
        >
          {tx.history}
        </Button>
      </div>

      {showHistory ? (
        <ul className="ed-assist-history" aria-label={tx.history}>
          {history.isLoading ? (
            <li>
              <Thinking label={tx.thinking} />
            </li>
          ) : null}
          {history.isError ? (
            <li role="alert" className="ed-assist-error">
              {tx.errHistory}
            </li>
          ) : null}
          {history.data && history.data.length === 0 ? <li className="ed-menu-empty">{tx.noHistory}</li> : null}
          {(history.data ?? []).map((c) => (
            <li key={c.id}>
              <button type="button" className="ed-menu-item" onClick={() => void openChat(c.id)}>
                <Icon name="clock" />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {c.title || new Date(c.updatedAt).toLocaleString()}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="ed-assist-body" aria-live="polite">
          {items.length === 0 ? (
            <div className="ed-assist-empty">
              <span className="ed-assist-mark" aria-hidden="true">
                <Icon name="sparkles" size={18} />
              </span>
              {tx.empty}
            </div>
          ) : null}
          {items.map((m, i) => (
            <div
              key={i}
              data-testid={m.role === 'user' ? 'row-user' : 'row-assistant'}
              data-role={m.role === 'user' ? 'user' : 'assistant'}
              className="ed-assist-row"
            >
              <Avatar role={m.role === 'user' ? 'user' : 'assistant'} initials={initials} />
              <div className={m.role === 'user' ? 'ed-assist-msg' : 'ed-assist-msg ed-assist-md'}>
                {m.role === 'user' ? <span dir="auto">{m.content}</span> : <AssistantMarkdown text={m.content} />}
              </div>
            </div>
          ))}
          {draft && sessionId ? <DraftCard key={sessionId + draft.title} draft={draft} sessionId={sessionId} isArabic={isArabic} /> : null}
          {send.isPending ? <Thinking label={tx.thinking} /> : null}
          {error ? (
            <div role="alert" className="ed-assist-error">
              {error}
            </div>
          ) : null}
          <div ref={endRef} />
        </div>
      )}

      <form
        className="ed-assist-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <input
          className="ed-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={tx.placeholder}
          aria-label={tx.placeholder}
          maxLength={4000}
          dir="auto"
        />
        <IconButton
          type="submit"
          primary
          icon="send-horizontal"
          label={tx.send}
          disabled={!input.trim() || send.isPending}
        />
      </form>
    </div>
  );
}

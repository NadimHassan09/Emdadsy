import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Sparkles, User as UserIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Button, Spinner } from '@ds';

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
    <div className="mt-2 rounded-lg border border-border bg-surface-card-muted p-3 text-xs" data-testid="assistant-draft">
      <div className="font-semibold text-text-strong">{summary.title}</div>
      <div className="mt-1 text-text-body">
        {tx.tables}: {summary.tables.length}
        {summary.tables.map((t, i) => (
          <div key={i} className="ms-2">
            {t.title}
            {t.columns.length ? ` — ${tx.columns}: ${t.columns.join(', ')}` : ''}
          </div>
        ))}
        <div>
          {tx.charts}: {summary.chartCount}
        </div>
      </div>
      <div className="mt-2 flex items-center gap-2" role="radiogroup" aria-label={tx.format}>
        {FORMATS.map((f) => (
          <label key={f} className="flex items-center gap-1">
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
      <div className="mt-1 text-text-muted">{tx.reportNote}</div>
      {error ? (
        <div role="alert" className="mt-1 text-danger-600">
          {error}
        </div>
      ) : null}
      <Button
        className="mt-2"
        size="sm"
        variant="primary"
        loading={confirm.isPending}
        onClick={() => confirm.mutate()}
        aria-label={tx.confirm}
      >
        {confirm.isPending ? tx.confirming : tx.confirm}
      </Button>
    </div>
  );
}

function Avatar({ role, initials }: { role: 'user' | 'assistant'; initials: string }) {
  return (
    <span
      data-testid={role === 'user' ? 'avatar-user' : 'avatar-assistant'}
      aria-hidden="true"
      className={
        'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ' +
        (role === 'user' ? 'bg-surface-sunken text-text-strong' : 'bg-cta text-white')
      }
    >
      {role === 'assistant' ? (
        <Sparkles size={15} />
      ) : initials ? (
        initials
      ) : (
        <UserIcon size={15} />
      )}
    </span>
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
    <div className="flex min-h-0 flex-1 flex-col" dir={isArabic ? 'rtl' : 'ltr'}>
      <div className="flex gap-2 border-b border-border-subtle px-3 py-2">
        <Button size="sm" variant="secondary" onClick={newChat} aria-label={tx.newChat}>
          {tx.newChat}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setShowHistory((v) => !v)}
          aria-label={tx.history}
          aria-expanded={showHistory}
        >
          {tx.history}
        </Button>
      </div>

      {showHistory ? (
        <ul className="min-h-0 flex-1 overflow-y-auto p-2 text-xs" aria-label={tx.history}>
          {history.isLoading ? <Spinner label={tx.thinking} /> : null}
          {history.isError ? <li role="alert">{tx.errHistory}</li> : null}
          {history.data && history.data.length === 0 ? <li className="p-2">{tx.noHistory}</li> : null}
          {(history.data ?? []).map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className="w-full rounded px-2 py-1.5 text-start hover:bg-surface-hover"
                onClick={() => void openChat(c.id)}
              >
                {c.title || new Date(c.updatedAt).toLocaleString()}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3 text-sm" aria-live="polite">
          {items.length === 0 ? <div className="text-text-muted">{tx.empty}</div> : null}
          {items.map((m, i) => (
            <div
              key={i}
              data-testid={m.role === 'user' ? 'row-user' : 'row-assistant'}
              className={'flex items-end gap-2 ' + (m.role === 'user' ? 'flex-row-reverse' : 'flex-row')}
            >
              <Avatar role={m.role === 'user' ? 'user' : 'assistant'} initials={initials} />
              <div
                className={
                  'max-w-[85%] min-w-0 rounded-lg px-3 py-2 ' +
                  (m.role === 'user' ? 'whitespace-pre-wrap bg-cta text-white' : 'bg-surface-sunken text-text-strong')
                }
              >
                {m.role === 'user' ? <span dir="auto">{m.content}</span> : <AssistantMarkdown text={m.content} />}
              </div>
            </div>
          ))}
          {draft && sessionId ? <DraftCard key={sessionId + draft.title} draft={draft} sessionId={sessionId} isArabic={isArabic} /> : null}
          {send.isPending ? (
            <div className="flex items-center gap-2 text-text-muted">
              <Spinner size="sm" label={tx.thinking} /> {tx.thinking}
            </div>
          ) : null}
          {error ? (
            <div role="alert" className="text-danger-600">
              {error}
            </div>
          ) : null}
          <div ref={endRef} />
        </div>
      )}

      <form
        className="flex gap-2 border-t border-border-subtle p-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <input
          className="min-w-0 flex-1 rounded-md border border-border-strong bg-surface-panel px-2 py-1.5 text-sm"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={tx.placeholder}
          aria-label={tx.placeholder}
          maxLength={4000}
        />
        <Button type="submit" size="md" variant="primary" disabled={!input.trim() || send.isPending} aria-label={tx.send}>
          {tx.send}
        </Button>
      </form>
    </div>
  );
}

import { useQuery } from '@tanstack/react-query';
import { StatusPill } from '@ds5';
import { useState, type ReactNode } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';

import { downloadOrderIntakeFile, getOrderIntakeLog, type OrderIntakeLogDetail } from '../api/order-intake-logs';
import { useAuth } from '../auth/AuthContext';
import { AdminListPageShell } from '../components/AdminListPageShell';
import { Button } from '../components/Button';
import { JsonBlock } from '../components/order-intake-logs/JsonBlock';
import { useToast } from '../components/ToastProvider';
import { QK } from '../constants/query-keys';
import {
  formatReceivedAt,
  channelLabel,
  formatValue,
  hasLengthMismatch,
  outcomeLabel,
  outcomeTone,
  prettyJson,
  prettyJsonString,
  transportWarnings,
  sentCurrencyLabel,
} from '../lib/order-intake-log-display';
import { defaultHomePath } from '../lib/rbac';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-4 rounded-xl border border-border bg-surface-card p-4">
      <h2 className="mb-3 text-sm font-semibold text-text-strong">{title}</h2>
      {children}
    </section>
  );
}

function KV({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
      {rows.map(([k, v]) => (
        <div key={k} className="flex gap-2">
          <dt className="w-40 shrink-0 text-text-muted">{k}</dt>
          <dd className="min-w-0 break-all font-mono text-text-body">{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="ed-textbtn ms-2 text-xs"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          window.setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? '✓' : label}
    </button>
  );
}

export function OrderIntakeLogDetailPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const allowed = user?.role === 'super_admin' || user?.role === 'wh_manager';

  const query = useQuery({
    queryKey: QK.orderIntakeLogs.detail(id),
    queryFn: () => getOrderIntakeLog(id),
    enabled: allowed && !!id,
  });

  if (user && !allowed) return <Navigate to={defaultHomePath(user.role)} replace />;

  const d: OrderIntakeLogDetail | undefined = query.data;
  const errMsg = query.error instanceof Error ? query.error.message : null;

  return (
    <AdminListPageShell
      icon="fa-clock-rotate-left"
      title={t('Order intake attempt', 'محاولة استلام طلب')}
      subtitle={
        <Link to="/order-intake-logs" className="ed-textbtn">
          ← {t('Back to Order intake log', 'العودة إلى سجل استلام الطلبات')}
        </Link>
      }
      isArabic={isArabic}
      showSectionNav={false}
    >
      {errMsg ? <p className="mb-3 text-sm text-status-danger-fg">{errMsg}</p> : null}
      {query.isLoading ? <p className="text-sm text-text-muted">{t('Loading…', 'جاري التحميل…')}</p> : null}
      {d ? <DetailBody d={d} isArabic={isArabic} toast={toast} /> : null}
    </AdminListPageShell>
  );
}

function DetailBody({
  d,
  isArabic,
  toast,
}: {
  d: OrderIntakeLogDetail;
  isArabic: boolean;
  toast: ReturnType<typeof useToast>;
}) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const mismatch = hasLengthMismatch(d.contentLengthHeader, d.bytesReceived);
  const warnings = transportWarnings(d.transport, isArabic);
  if (mismatch && !d.transport?.lengthMismatch) {
    warnings.push(
      t(
        'Body shorter than its Content-Length (possible lost data)',
        'الجسم يختلف عن Content-Length (احتمال فقدان بيانات)',
      ),
    );
  }
  const rawIsJson = d.rawBody != null && prettyJsonString(d.rawBody) !== d.rawBody;
  const processed = d.processedBody === undefined || d.processedBody === null ? '' : prettyJson(d.processedBody);
  const responsePretty = prettyJsonString(d.responseBody);

  async function onDownload() {
    try {
      await downloadOrderIntakeFile(d.id, d.file?.name);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : t('Download failed.', 'فشل التنزيل.'));
    }
  }

  return (
    <>
      <Section title={t('Summary', 'الملخص')}>
        <KV
          rows={[
            [t('Received', 'الاستلام'), formatReceivedAt(d.receivedAt)],
            [t('Duration', 'المدة'), d.durationMs != null ? `${d.durationMs} ms` : '—'],
            [t('Channel', 'القناة'), channelLabel(d.channel, isArabic)],
            [t('Outcome', 'النتيجة'), <StatusPill key="o" tone={outcomeTone(d.outcome)}>{outcomeLabel(d.outcome, isArabic)}</StatusPill>],
            [t('HTTP status', 'حالة HTTP'), d.statusCode ?? '—'],
            [
              t('Request id', 'معرّف الطلب'),
              d.requestId ? (
                <span key="r">
                  {d.requestId}
                  <CopyButton text={d.requestId} label={t('Copy', 'نسخ')} />
                </span>
              ) : (
                '—'
              ),
            ],
            [t('Client', 'العميل'), d.companyName ?? d.companyId ?? '—'],
            [t('Actor', 'المستخدم'), d.actorId ? `${d.actorId}${d.actorRole ? ` (${d.actorRole})` : ''}` : '—'],
            [t('API credential', 'مفتاح API'), d.apiCredentialId ?? '—'],
            [
              t('Order', 'الطلب'),
              d.omsOrderId && d.orderNumber ? (
                <Link key="ord" to={`/oms/orders/${d.omsOrderId}`} className="ed-textbtn">
                  {d.orderNumber}
                </Link>
              ) : (
                d.orderNumber ?? '—'
              ),
            ],
            [t('External order id', 'المعرّف الخارجي'), d.externalOrderId ?? '—'],
            [t('Recipient', 'المستلم'), d.recipientName ?? '—'],
            [t('Phone', 'الهاتف'), d.recipientPhone ?? '—'],
            ['COD', d.codAmount ?? '—'],
            [t('Currency sent', 'العملة المرسلة'), sentCurrencyLabel(d.currency, isArabic) ?? '—'],
          ]}
        />
      </Section>

      <Section title={t('Connection', 'الاتصال')}>
        {warnings.length > 0 ? (
          <ul className="mb-3 list-disc space-y-1 rounded-lg border border-status-danger-fg/40 bg-status-danger-bg/30 p-3 ps-6 text-xs text-status-danger-fg">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        ) : null}
        <KV
          rows={[
            [t('Client IP', 'عنوان IP للعميل'), d.clientIp ?? '—'],
            [t('Forwarded-for chain', 'سلسلة X-Forwarded-For'), d.forwardedFor ?? '—'],
            [t('Proxy IP', 'عنوان الوسيط'), d.proxyIp ?? '—'],
            [t('User agent', 'وكيل المستخدم'), d.userAgent ?? '—'],
            [t('Method + path', 'الطريقة والمسار'), `${d.method} ${d.path}`],
            [t('Content type', 'نوع المحتوى'), d.contentType ?? '—'],
            [
              t('Content-Length header', 'ترويسة Content-Length'),
              <span key="cl" className={mismatch ? 'font-semibold text-status-danger-fg' : undefined}>
                {d.contentLengthHeader ?? '—'}
              </span>,
            ],
            [
              t('Bytes received', 'البايتات المستلمة'),
              <span key="br" className={mismatch ? 'font-semibold text-status-danger-fg' : undefined}>
                {d.bytesReceived ?? '—'}
              </span>,
            ],
            [t('Content encoding', 'ترميز المحتوى'), d.contentEncoding ?? '—'],
            [t('HTTP version', 'إصدار HTTP'), d.transport?.httpVersion ?? '—'],
          ]}
        />
      </Section>

      <Section title={t('Request headers', 'ترويسات الطلب')}>
        {Object.keys(d.requestHeaders ?? {}).length === 0 ? (
          <p className="text-xs text-text-muted">—</p>
        ) : (
          <table className="w-full text-xs">
            <tbody>
              {Object.entries(d.requestHeaders).map(([k, v]) => (
                <tr key={k} className="border-b border-border last:border-0">
                  <td className="w-56 py-1 pe-3 font-mono text-text-muted">{k}</td>
                  <td className="break-all py-1 font-mono text-text-body">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title={t('What the client sent', 'ما أرسله العميل')}>
        {d.file ? (
          <div className="mb-3">
            <KV
              rows={[
                [t('File name', 'اسم الملف'), d.file.name],
                [t('Size', 'الحجم'), `${d.file.size} bytes`],
                ['SHA-256', d.file.sha256],
                [t('MIME', 'MIME'), d.file.mime ?? '—'],
              ]}
            />
            <div className="mt-3">
              <Button type="button" variant="secondary" onClick={() => void onDownload()}>
                {t('Download original file', 'تنزيل الملف الأصلي')}
              </Button>
            </div>
          </div>
        ) : null}
        {d.rawBodyTruncated ? (
          <p className="mb-2 text-xs text-status-warning-fg">
            {t('The body was too large — only the first part is stored.', 'الجسم كبير جداً — تم حفظ الجزء الأول فقط.')}
          </p>
        ) : null}
        {d.rawBody != null ? (
          <>
            <JsonBlock text={rawIsJson ? prettyJsonString(d.rawBody) : d.rawBody} />
            {rawIsJson ? (
              <details className="mt-2 text-xs text-text-muted">
                <summary className="cursor-pointer">{t('Exact text as received', 'النص كما وصل تماماً')}</summary>
                <JsonBlock text={d.rawBody} />
              </details>
            ) : null}
          </>
        ) : d.file ? null : (
          <p className="text-xs text-text-muted">{t('No body was received.', 'لم يتم استلام أي جسم.')}</p>
        )}
      </Section>

      <Section title={t('Changes between what was sent and what we processed', 'التغييرات بين ما أُرسل وما عالجناه')}>
        {processed === '' ? (
          <p className="text-xs text-text-body">
            {d.file
              ? t('Orders from a file: compare the original file with the result below.', 'طلبات من ملف: قارن الملف الأصلي بالنتيجة أدناه.')
              : t('Nothing to compare: the request was refused before it was processed.', 'لا شيء للمقارنة: رُفض الطلب قبل معالجته.')}
          </p>
        ) : d.changes.length === 0 ? (
          <p className="text-xs text-text-body">{t('No changes', 'لا توجد تغييرات')}</p>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-start text-text-muted">
                <th className="py-1 text-start">{t('Field', 'الحقل')}</th>
                <th className="py-1 text-start">{t('Kind', 'النوع')}</th>
                <th className="py-1 text-start">{t('Received', 'المستلم')}</th>
                <th className="py-1 text-start">{t('Processed', 'المعالج')}</th>
              </tr>
            </thead>
            <tbody>
              {d.changes.map((c, i) => (
                <tr key={`${c.path}:${i}`} className="border-t border-border align-top">
                  <td className="py-1 pe-3 font-mono">{c.path}</td>
                  <td className="py-1 pe-3">{c.kind}</td>
                  <td className="whitespace-pre-wrap break-all py-1 pe-3 font-mono">{formatValue(c.received)}</td>
                  <td className="whitespace-pre-wrap break-all py-1 font-mono">{formatValue(c.processed)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title={t('What we processed', 'ما عالجناه')}>
        {processed === '' ? <p className="text-xs text-text-muted">—</p> : <JsonBlock text={processed} />}
      </Section>

      <Section title={t('Result', 'النتيجة')}>
        <KV
          rows={[
            [t('Status code', 'رمز الحالة'), d.statusCode ?? '—'],
            [t('Outcome', 'النتيجة'), <StatusPill key="o" tone={outcomeTone(d.outcome)}>{outcomeLabel(d.outcome, isArabic)}</StatusPill>],
            [t('Error code', 'رمز الخطأ'), d.errorCode ?? '—'],
            [t('Error message', 'رسالة الخطأ'), d.errorMessage ?? '—'],
          ]}
        />
        {d.errorFields && Object.keys(d.errorFields).length > 0 ? (
          <table className="mt-3 w-full text-xs">
            <tbody>
              {Object.entries(d.errorFields).map(([k, v]) => (
                <tr key={k} className="border-t border-border">
                  <td className="w-56 py-1 pe-3 font-mono text-text-muted">{k}</td>
                  <td className="py-1 text-text-body">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        <div className="mt-3">
          <JsonBlock text={responsePretty} />
        </div>
      </Section>
    </>
  );
}

export default OrderIntakeLogDetailPage;

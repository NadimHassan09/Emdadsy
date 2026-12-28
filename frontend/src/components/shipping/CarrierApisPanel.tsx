import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useState } from 'react';
import { SectionContainer } from '@ds';

import { ShippingApi, type ShippingProviderAdminView } from '../../api/shipping';
import { QK } from '../../constants/query-keys';
import { stripPackedErrorBlock } from '../../lib/safe-error-text';
import { useWmsTranslation } from '../../lib/ui-i18n';
import { Button } from '../Button';
import { ConfirmModal } from '../ConfirmModal';
import { TextField } from '../TextField';
import { useToast } from '../ToastProvider';
import { CarrierLiraSwitch } from './CarrierLiraSwitch';
import { CarrierWebhookSwitch } from './CarrierWebhookSwitch';
import { parsePackedShipmentError } from './ShipmentErrorActions';
import { formatTimestamp } from './format-timestamp';

function connectionCardClass(connected: boolean): string {
  return connected
    ? 'border-status-success-border bg-status-success-bg text-status-success-fg'
    : 'border-border bg-surface-card-muted text-text-body';
}

function ProviderCard({
  provider,
  canMutate,
  canAllowLira,
}: {
  provider: ShippingProviderAdminView;
  canMutate: boolean;
  canAllowLira: boolean;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { t, isArabic } = useWmsTranslation();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [updatedSecret, setUpdatedSecret] = useState('');
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [webhookOpen, setWebhookOpen] = useState(false);
  const [senaSecretModalOpen, setSenaSecretModalOpen] = useState(false);

  const isSila = provider.code === 'SILA_SY';
  const isSena = provider.code === 'SENA_EXPRESS';
  const isFatih = provider.code === 'FATIH_CARGO';
  const usesApiKeyAuth = isSila || isSena || isFatih;
  const supportsManualWebhookSecret = isSena || isFatih;

  const connectMutation = useMutation({
    mutationFn: () =>
      ShippingApi.connectProvider(provider.code, {
        username,
        password: usesApiKeyAuth ? (password.trim() || 'N/A') : password,
        webhookSecret:
          supportsManualWebhookSecret && webhookSecret.trim() ? webhookSecret.trim() : undefined,
      }),
    onSuccess: () => {
      setUsername('');
      setPassword('');
      setWebhookSecret('');
      toast.success(
        t([
          `${provider.name} connected.`,
          `تم ربط ${provider.name}.`,
        ]),
      );
      void queryClient.invalidateQueries({ queryKey: QK.shipping.providers });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  // Always this environment's own origin (never a hardcoded domain).
  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/shipping/webhooks/${provider.code}`
      : `/api/shipping/webhooks/${provider.code}`;

  const updateSenaSecretMutation = useMutation({
    mutationFn: () =>
      ShippingApi.registerWebhook(provider.code, {
        webhookUrl,
        secret: updatedSecret.trim(),
      }),
    onSuccess: (result) => {
      setSenaSecretModalOpen(false);
      setUpdatedSecret('');
      toast.success(
        result.message ||
          t(['Webhook secret updated successfully.', 'تم حفظ سر الويب هوك بنجاح.']),
      );
      void queryClient.invalidateQueries({ queryKey: QK.shipping.providers });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const testMutation = useMutation({
    mutationFn: () => ShippingApi.testProvider(provider.code),
    onSuccess: (result) => {
      if (!result.ok) {
        toast.error(result.message ?? t(['Connection test failed.', 'فشل اختبار الاتصال.']));
        void queryClient.invalidateQueries({ queryKey: QK.shipping.providers });
        return;
      }
      toast.success(
        result.message?.trim()
          ? result.message
          : t(['Connection OK', 'الاتصال سليم']),
      );
      void queryClient.invalidateQueries({ queryKey: QK.shipping.providers });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const registerWebhookMutation = useMutation({
    mutationFn: () =>
      ShippingApi.registerWebhook(provider.code, { webhookUrl }),
    onSuccess: (result) => {
      setWebhookOpen(false);
      if (!result.ok) {
        toast.error(result.message ?? t(['Webhook registration failed.', 'فشل تسجيل الويب هوك.']));
        return;
      }
      toast.success(
        t([
          result.secretSaved
            ? 'Webhook registered with the carrier. Signing secret stored on the server.'
            : result.message || 'Webhook registered.',
          result.secretSaved
            ? 'تم تسجيل الويب هوك لدى الناقل. تم حفظ سر التوقيع على الخادم.'
            : result.message || 'تم تسجيل الويب هوك.',
        ]),
      );
      void queryClient.invalidateQueries({ queryKey: QK.shipping.providers });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const disconnectMutation = useMutation({
    mutationFn: () => ShippingApi.disconnectProvider(provider.code),
    onSuccess: () => {
      setDisconnectOpen(false);
      toast.success(
        t([
          `${provider.name} disconnected.`,
          `تم فصل ${provider.name}.`,
        ]),
      );
      void queryClient.invalidateQueries({ queryKey: QK.shipping.providers });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const onConnect = (e: FormEvent) => {
    e.preventDefault();
    if (!username.trim() || (!usesApiKeyAuth && !password)) {
      toast.error(
        usesApiKeyAuth
          ? t(['API Key is required.', 'مفتاح API مطلوب.'])
          : t(['Username and password are required.', 'اسم المستخدم وكلمة المرور مطلوبان.']),
      );
      return;
    }
    if (isSila && !username.trim().startsWith('sila_live_')) {
      toast.error(
        t([
          'Sila API key must start with "sila_live_".',
          'يجب أن يبدأ مفتاح Sila API بـ "sila_live_".',
        ]),
      );
      return;
    }
    connectMutation.mutate();
  };

  return (
    <SectionContainer
      title={provider.name}
      description={t([
        `Provider code: ${provider.code}`,
        `رمز المزود: ${provider.code}`,
      ])}
      actions={
        canMutate && provider.connected ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              loading={testMutation.isPending}
              onClick={() => testMutation.mutate()}
            >
              {t(['Test connection', 'اختبار الاتصال'])}
            </Button>
            {isSila ? (
              <Button
                variant="secondary"
                loading={registerWebhookMutation.isPending}
                onClick={() => setWebhookOpen(true)}
              >
                {t(['Register webhook', 'تسجيل الويب هوك'])}
              </Button>
            ) : null}
            {supportsManualWebhookSecret ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setUpdatedSecret('');
                  setSenaSecretModalOpen(true);
                }}
              >
                {t(['Configure Webhook Secret', 'ضبط سر الويب هوك'])}
              </Button>
            ) : null}
            <Button variant="danger" onClick={() => setDisconnectOpen(true)}>
              {t(['Disconnect', 'فصل'])}
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className={`rounded-xl border-2 p-4 ${connectionCardClass(provider.connected)}`}>
          <p className="text-xs font-medium uppercase tracking-wide opacity-80">
            {t(['Connection status', 'حالة الاتصال'])}
          </p>
          <p className="mt-1 text-lg font-semibold">
            {provider.connected
              ? t(['Connected', 'متصل'])
              : t(['Not connected', 'غير متصل'])}
          </p>
          {provider.connectedBy ? (
            <p className="mt-2 text-xs opacity-80">
              {provider.connectedBy.fullName || provider.connectedBy.email}
            </p>
          ) : null}
        </div>

        <div className="rounded-xl border border-border bg-surface-card p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-text-muted">
            {usesApiKeyAuth ? t(['API Key', 'مفتاح API']) : t(['Username', 'اسم المستخدم'])}
          </p>
          <p className="mt-1 font-mono text-sm font-semibold text-text-strong">
            {provider.connected
              ? provider.usernameMasked ?? '********'
              : t(['Not saved', 'غير محفوظ'])}
          </p>
          <p className="mt-1 text-xs text-text-muted">
            {usesApiKeyAuth
              ? t(['API key is stored encrypted.', 'يتم تخزين مفتاح API مشفراً.'])
              : t([
                  'Password is never shown after save.',
                  'لا تُعرض كلمة المرور بعد الحفظ.',
                ])}
          </p>
        </div>

        <div className="rounded-xl border border-border bg-surface-card p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-text-muted">
            {t(['Last test', 'آخر اختبار'])}
          </p>
          <p className="mt-1 text-sm font-semibold text-text-strong">
            {provider.lastTestStatus ?? '—'}
          </p>
          <p className="mt-1 text-xs text-text-muted">
            {formatTimestamp(provider.lastTestedAt)}
          </p>
          {provider.lastErrorSafe ? (
            <p className="mt-2 text-xs text-status-danger-fg">{stripPackedErrorBlock(provider.lastErrorSafe) || parsePackedShipmentError(provider.lastErrorSafe)?.message}</p>
          ) : null}
        </div>
      </div>

      {canMutate && !provider.connected ? (
        <form onSubmit={onConnect} className="mt-4 grid gap-3 md:grid-cols-2">
          <TextField
            label={usesApiKeyAuth ? t(['API Key', 'مفتاح API']) : t(['Username', 'اسم المستخدم'])}
            value={username}
            autoComplete="off"
            placeholder={
              isSila ? 'sila_live_...' : isSena ? 'e.g. sena_api_key_...' : isFatih ? 'fc_live_...' : ''
            }
            onChange={(e) => setUsername(e.target.value)}
          />
          {supportsManualWebhookSecret ? (
            <TextField
              label={t(['Webhook Secret (Optional)', 'سر الويب هوك (اختياري)'])}
              type="password"
              value={webhookSecret}
              autoComplete="new-password"
              placeholder={
                isFatih
                  ? t(['Webhook secret from Fatih store portal', 'سر الويب هوك من لوحة متجر الفاتح'])
                  : t(['Webhook secret from SENA settings', 'سر الويب هوك من إعدادات سينا'])
              }
              onChange={(e) => setWebhookSecret(e.target.value)}
            />
          ) : !usesApiKeyAuth ? (
            <TextField
              label={t(['Password', 'كلمة المرور'])}
              type="password"
              value={password}
              autoComplete="new-password"
              onChange={(e) => setPassword(e.target.value)}
            />
          ) : null}
          <div className="md:col-span-2">
            <Button type="submit" variant="brand" loading={connectMutation.isPending}>
              {t(['Connect', 'ربط'])}
            </Button>
          </div>
        </form>
      ) : null}

      {provider.connected ? (
        <div className="mt-4 rounded-xl border border-border bg-surface-card p-4">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium uppercase tracking-wide text-text-muted">
              {t(['Webhook receive URL', 'عنوان استقبال الويب هوك'])}
            </p>
            {supportsManualWebhookSecret && (
              <span
                className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-medium ${
                  provider.webhookRegistered
                    ? 'bg-status-success-bg text-status-success-fg'
                    : 'bg-status-warning-bg text-status-warning-fg'
                }`}
              >
                {provider.webhookRegistered
                  ? t(['Secret Configured', 'السر مُعد'])
                  : t(['No Secret Configured', 'لم يُضبط السر'])}
              </span>
            )}
          </div>
          <p className="mt-1 break-all font-mono text-xs text-text-strong">{webhookUrl}</p>
          <p className="mt-1 text-xs text-text-muted">
            {isFatih
              ? t([
                  'Copy this URL into Fatih store Webhooks, then save the whsec_ signing secret here.',
                  'انسخ هذا الرابط إلى إشعارات لوحة متجر الفاتح، ثم احفظ سر التوقيع whsec_ هنا.',
                ])
              : isSena
                ? t([
                    'Copy this URL and configure it in SENA merchant dashboard under Settings > API / Webhooks along with your Webhook Secret.',
                    'انسخ هذا الرابط واضبطه في لوحة تحكم تاجر SENA تحت إعدادات الربط والـ Webhook مع سر التوقيع الخاص بك.',
                  ])
                : provider.webhookRegistered
                  ? t(['Signing secret is stored on the server.', 'سر التوقيع محفوظ على الخادم.'])
                  : isSila
                    ? t([
                        'Not registered at Sila yet. Register writes the URL to Sila and stores the secret here.',
                        'غير مسجّل عند صلة بعد. التسجيل يكتب العنوان عند صلة ويحفظ السر هنا.',
                      ])
                    : t([
                        'Babel webhook registration is disabled until dummy receive and signature checks pass.',
                        'تسجيل ويب هوك بابل متوقف حتى نجاح الاستقبال الوهمي والتحقق من التوقيع.',
                      ])}
          </p>
        </div>
      ) : null}

      {/* M1-01b (FIN-0220): the per-carrier "Webhook updates" switch. */}
      {provider.supportsWebhooks ? (
        <CarrierWebhookSwitch provider={provider} canMutate={canMutate} isArabic={isArabic} />
      ) : null}
      <CarrierLiraSwitch provider={provider} canMutate={canAllowLira} isArabic={isArabic} />

      {canMutate && isSila ? (
        <ConfirmModal
          open={webhookOpen}
          title={t(['Register Sila webhook?', 'تسجيل ويب هوك صلة؟'])}
          confirmLabel={t(['Register at Sila', 'تسجيل عند صلة'])}
          cancelLabel={t(['Cancel', 'إلغاء'])}
          loading={registerWebhookMutation.isPending}
          onConfirm={() => registerWebhookMutation.mutate()}
          onClose={() => setWebhookOpen(false)}
        >
          {t([
            `This posts this system's webhook URL to Sila and stores the signing secret on this server only. URL: ${webhookUrl}`,
            `سيتم إرسال عنوان الويب هوك الخاص بهذا النظام إلى صلة وحفظ سر التوقيع على هذا الخادم فقط. العنوان: ${webhookUrl}`,
          ])}
        </ConfirmModal>
      ) : null}

      {canMutate && supportsManualWebhookSecret ? (
        <ConfirmModal
          open={senaSecretModalOpen}
          title={
            isFatih
              ? t(['Configure Fatih Webhook Secret', 'ضبط سر ويب هوك الفاتح'])
              : t(['Configure SENA Webhook Secret', 'ضبط سر ويب هوك SENA'])
          }
          confirmLabel={t(['Save Secret', 'حفظ السر'])}
          cancelLabel={t(['Cancel', 'إلغاء'])}
          loading={updateSenaSecretMutation.isPending}
          onConfirm={() => updateSenaSecretMutation.mutate()}
          onClose={() => setSenaSecretModalOpen(false)}
        >
          <div className="space-y-3">
            <p className="text-sm text-text-muted">
              {isFatih
                ? t([
                    'Paste the whsec_ signing secret shown once when you add the webhook URL in the Fatih store portal.',
                    'الصق سر التوقيع whsec_ الذي يظهر مرة واحدة عند إضافة رابط الويب هوك في لوحة متجر الفاتح.',
                  ])
                : t([
                    'Enter the Webhook Secret provided by SENA merchant settings. This will be used to verify the x-sena-signature HMAC on incoming events.',
                    'أدخل سر الويب هوك المتاح في إعدادات تاجر SENA للتحقق من توقيع HMAC x-sena-signature على الإشعارات الواردة.',
                  ])}
            </p>
            <TextField
              label={t(['Webhook Secret', 'سر الويب هوك'])}
              type="password"
              value={updatedSecret}
              placeholder={isFatih ? 'whsec_...' : 'e.g. sena_sec_...'}
              onChange={(e) => setUpdatedSecret(e.target.value)}
            />
          </div>
        </ConfirmModal>
      ) : null}

      {canMutate ? (
        <ConfirmModal
          open={disconnectOpen}
          title={t(['Disconnect carrier?', 'فصل الناقل؟'])}
          confirmLabel={t(['Disconnect', 'فصل'])}
          cancelLabel={t(['Cancel', 'إلغاء'])}
          danger
          loading={disconnectMutation.isPending}
          onConfirm={() => disconnectMutation.mutate()}
          onClose={() => setDisconnectOpen(false)}
        >
          {t([
            'Encrypted credentials will be removed. Existing shipments are not deleted.',
            'ستُزال بيانات الاعتماد المشفّرة. لن تُحذف الشحنات الحالية.',
          ])}
        </ConfirmModal>
      ) : null}
    </SectionContainer>
  );
}

/** The carrier accounts: connect, test, webhook, and who may collect lira (super admins decide). */
export function CarrierApisPanel({ canMutate, canAllowLira }: { canMutate: boolean; canAllowLira: boolean }) {
  const { t } = useWmsTranslation();
  const providersQuery = useQuery({
    queryKey: QK.shipping.providers,
    queryFn: () => ShippingApi.listProviders(),
  });

  return (
    <>
      <SectionContainer
        title={t(['Carriers', 'الناقلون'])}
        description={t([
          'Connect carrier accounts (e.g. Babel Express). Credentials are stored encrypted; passwords are never shown after save.',
          'اربط حسابات الناقلين (مثل Babel Express). تُخزَّن بيانات الاعتماد مشفّرة؛ لا تُعرض كلمات المرور بعد الحفظ.',
        ])}
      >
        {providersQuery.isLoading ? (
          <p className="text-sm text-text-muted">{t(['Loading…', 'جارٍ التحميل…'])}</p>
        ) : providersQuery.isError ? (
          <p className="text-sm text-status-danger-fg">{providersQuery.error.message}</p>
        ) : (providersQuery.data?.length ?? 0) === 0 ? (
          <p className="text-sm text-text-muted">
            {t(['No shipping providers configured.', 'لا يوجد ناقلون مُعدّون.'])}
          </p>
        ) : (
          <p className="text-sm text-text-muted">
            {t([
              `${providersQuery.data!.length} provider(s) available.`,
              `${providersQuery.data!.length} مزود/مزودين متاحين.`,
            ])}
          </p>
        )}
      </SectionContainer>

      {(providersQuery.data ?? []).map((provider) => (
        <ProviderCard key={provider.code} provider={provider} canMutate={canMutate} canAllowLira={canAllowLira} />
      ))}
    </>
  );
}

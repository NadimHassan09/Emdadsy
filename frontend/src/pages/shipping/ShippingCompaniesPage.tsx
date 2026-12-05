import { stripPackedErrorBlock } from '../../lib/safe-error-text';
import { parsePackedShipmentError } from '../../components/shipping/ShipmentErrorActions';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { SectionContainer } from '@ds';

import {
  ShippingApi,
  type ShippingOriginAddress,
  type ShippingProviderAdminView,
} from '../../api/shipping';
import { useAuth } from '../../auth/AuthContext';
import { Button } from '../../components/Button';
import { ConfirmModal } from '../../components/ConfirmModal';
import { CarrierWebhookSwitch } from '../../components/shipping/CarrierWebhookSwitch';
import { TextField } from '../../components/TextField';
import { useToast } from '../../components/ToastProvider';
import { QK } from '../../constants/query-keys';
import { defaultHomePath } from '../../lib/rbac';
import { useWmsTranslation } from '../../lib/ui-i18n';

/** The platform stores the rate in old pounds per USD; the screen shows and takes new pounds (1 new = 100 old). */
const OLD_PER_NEW = 100;

/**
 * FIN-0221 (D-023, D-061): the USD/SYP rate is entered by a super admin. The automatic exchange-rate
 * module is retired; a rate fetched automatically before that is shown as read-only history.
 */
function FxRateCard({ canEdit }: { canEdit: boolean }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { t } = useWmsTranslation();
  const [rate, setRate] = useState('');
  const query = useQuery({
    queryKey: ['shipping', 'fx'],
    queryFn: () => ShippingApi.getFx(),
  });
  useEffect(() => {
    if (query.data?.manualRate != null) setRate(String(query.data.manualRate / OLD_PER_NEW));
  }, [query.data?.manualRate]);
  const saveManual = useMutation({
    mutationFn: () => ShippingApi.saveFx({ mode: 'manual', manualRate: Number(rate) * OLD_PER_NEW }),
    onSuccess: () => {
      toast.success(t(['Manual rate saved.', 'تم حفظ السعر اليدوي.']));
      void queryClient.invalidateQueries({ queryKey: ['shipping', 'fx'] });
    },
    onError: (err: Error) => toast.error(err.message),
  });
  const fx = query.data;
  const newRate = fx?.activeRate != null ? fx.activeRate / OLD_PER_NEW : null;
  const history = fx?.retiredAutomaticRate ?? null;
  return (
    <SectionContainer
      title={t(['Exchange rates', 'أسعار الصرف'])}
      description={t([
        'Clients and invoices use USD only. The pound is used with carriers. 1 new SYP = 100 old SYP is fixed. Every SYP conversion uses the rate entered here; rates are not fetched automatically.',
        'العملاء والفواتير بالدولار فقط. الليرة تُستخدم مع شركات الشحن. 1 ليرة جديدة = 100 قديمة ثابتة. كل تحويل بالليرة يستخدم السعر المُدخل هنا؛ لا يُجلب السعر تلقائيًا.',
      ])}
    >
      {query.isLoading ? (
        <p className="text-sm text-text-muted">{t(['Loading…', 'جارٍ التحميل…'])}</p>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-text-body">
            {t(['Active rate', 'السعر الحالي'])}:{' '}
            <strong>
              {newRate != null
                ? `1 USD = ${newRate.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${t(['new SYP', 'ليرة جديدة'])} = ${(fx?.activeRate ?? 0).toLocaleString(undefined, { maximumFractionDigits: 0 })} ${t(['old SYP', 'ليرة قديمة'])}`
                : '—'}
            </strong>
            {' · '}
            {t(['Manual', 'يدوي'])}
            {fx?.usable ? '' : ` · ${t(['No rate entered: SYP amounts cannot be converted', 'لا يوجد سعر: لا يمكن تحويل مبالغ الليرة'])}`}
          </p>
          <p className="text-sm text-text-muted">
            {t(['Last saved', 'آخر حفظ'])}: {formatTimestamp(fx?.lastSuccessfulAt)}
          </p>
          {history ? (
            <p className="text-sm text-text-muted">
              {t(['Old automatic rate (history only, not used)', 'السعر التلقائي القديم (للسجل فقط، غير مستخدم)'])}:{' '}
              1 USD = {(history.rate / OLD_PER_NEW).toLocaleString(undefined, { maximumFractionDigits: 2 })}{' '}
              {t(['new SYP', 'ليرة جديدة'])} · {formatTimestamp(history.at)}
            </p>
          ) : null}
          {canEdit ? (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event: FormEvent) => {
                event.preventDefault();
                saveManual.mutate();
              }}
            >
              <TextField
                label={t(['Manual rate (new SYP per 1 USD)', 'سعر يدوي (ليرة جديدة لكل دولار)'])}
                value={rate}
                onChange={(e) => setRate(e.target.value)}
                inputMode="decimal"
              />
              <Button type="submit" disabled={saveManual.isPending}>
                {t(['Save manual rate', 'حفظ السعر اليدوي'])}
              </Button>
            </form>
          ) : null}
        </div>
      )}
    </SectionContainer>
  );
}

function canAccessShippingAdmin(role: string | undefined): boolean {
  return role === 'super_admin' || role === 'wh_manager';
}

function connectionCardClass(connected: boolean): string {
  return connected
    ? 'border-status-success-border bg-status-success-bg text-status-success-fg'
    : 'border-border bg-surface-card-muted text-text-body';
}

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

function ProviderCard({
  provider,
  canMutate,
}: {
  provider: ShippingProviderAdminView;
  canMutate: boolean;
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
            ? 'تم تسجيل الويب هوك لدى شركة الشحن. تم حفظ سر التوقيع على الخادم.'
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
          title={t(['Disconnect shipping company?', 'فصل شركة الشحن؟'])}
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

function PickupAddressCard({ canEdit }: { canEdit: boolean }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { t } = useWmsTranslation();
  const [contactName, setContactName] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [district, setDistrict] = useState('');
  const [street, setStreet] = useState('');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');

  const query = useQuery({
    queryKey: QK.shipping.originAddress,
    queryFn: () => ShippingApi.getOriginAddress(),
  });

  const saved = query.data;
  useEffect(() => {
    if (!saved) return;
    setContactName(saved.contactName);
    setPhone(saved.phone);
    setCity(saved.city);
    setDistrict(saved.district ?? '');
    setStreet(saved.street);
    setLat(saved.lat != null ? String(saved.lat) : '');
    setLng(saved.lng != null ? String(saved.lng) : '');
  }, [saved]);

  const saveMutation = useMutation({
    mutationFn: () =>
      ShippingApi.saveOriginAddress({
        contactName: contactName.trim(),
        phone: phone.trim(),
        city: city.trim(),
        district: district.trim() || undefined,
        street: street.trim(),
        ...(lat.trim() ? { lat: Number(lat) } : {}),
        ...(lng.trim() ? { lng: Number(lng) } : {}),
      }),
    onSuccess: (row: ShippingOriginAddress) => {
      toast.success(t(['Pickup address saved.', 'تم حفظ عنوان الاستلام.']));
      queryClient.setQueryData(QK.shipping.originAddress, row);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const onSave = (e: FormEvent) => {
    e.preventDefault();
    if (!contactName.trim() || !phone.trim() || !city.trim() || !street.trim()) {
      toast.error(t(['Name, phone, city, and street are required.', 'الاسم والهاتف والمدينة والشارع مطلوبة.']));
      return;
    }
    saveMutation.mutate();
  };

  return (
    <SectionContainer
      title={t(['Pickup address', 'عنوان الاستلام'])}
      description={t([
        'Set once by a super admin. Every shipping company collects the parcel from this address. The customer delivery address stays on the order.',
        'يحدده مدير النظام مرة واحدة. تستلم كل شركات الشحن الشحنة من هذا العنوان. عنوان توصيل العميل يبقى على الطلب.',
      ])}
    >
      {query.isLoading ? (
        <p className="text-sm text-text-muted">{t(['Loading…', 'جارٍ التحميل…'])}</p>
      ) : (
        <form onSubmit={onSave} className="grid gap-3 md:grid-cols-2">
          <TextField
            label={t(['Contact name', 'اسم جهة الاتصال'])}
            value={contactName}
            disabled={!canEdit}
            onChange={(e) => setContactName(e.target.value)}
          />
          <TextField
            label={t(['Phone', 'الهاتف'])}
            value={phone}
            disabled={!canEdit}
            onChange={(e) => setPhone(e.target.value)}
          />
          <TextField
            label={t(['City', 'المدينة'])}
            value={city}
            disabled={!canEdit}
            onChange={(e) => setCity(e.target.value)}
          />
          <TextField
            label={t(['District', 'الحي'])}
            value={district}
            disabled={!canEdit}
            onChange={(e) => setDistrict(e.target.value)}
          />
          <div className="md:col-span-2">
            <TextField
              label={t(['Street', 'الشارع'])}
              value={street}
              disabled={!canEdit}
              onChange={(e) => setStreet(e.target.value)}
            />
          </div>
          <TextField
            label={t(['Latitude', 'خط العرض'])}
            value={lat}
            disabled={!canEdit}
            onChange={(e) => setLat(e.target.value)}
          />
          <TextField
            label={t(['Longitude', 'خط الطول'])}
            value={lng}
            disabled={!canEdit}
            onChange={(e) => setLng(e.target.value)}
          />
          {canEdit ? (
            <div className="md:col-span-2">
              <Button type="submit" variant="brand" loading={saveMutation.isPending}>
                {t(['Save pickup address', 'حفظ عنوان الاستلام'])}
              </Button>
            </div>
          ) : (
            <p className="md:col-span-2 text-sm text-text-muted">
              {t([
                'Only a super admin can change this address.',
                'مدير النظام فقط يمكنه تغيير هذا العنوان.',
              ])}
            </p>
          )}
        </form>
      )}
    </SectionContainer>
  );
}

export function ShippingCompaniesPage() {
  const { user } = useAuth();
  const { t } = useWmsTranslation();
  const canAccess = canAccessShippingAdmin(user?.role);
  const canMutate = canAccess;
  const canEditPickup = user?.role === 'super_admin';

  const providersQuery = useQuery({
    queryKey: QK.shipping.providers,
    queryFn: () => ShippingApi.listProviders(),
    enabled: canAccess,
  });

  if (!canAccess) {
    return <Navigate to={defaultHomePath(user?.role)} replace />;
  }

  return (
    <div className="space-y-4 animate-enter">
      {canEditPickup ? (
        <Link to="/shipping/fee-rates" className="text-sm font-medium text-brand-700 hover:underline">
          {t(['Shipping Fee Rate', 'أسعار الشحن للعملاء'])}
        </Link>
      ) : null}
      <SectionContainer
        title={t(['Shipping Companies', 'شركات الشحن'])}
        description={t([
          'Connect carrier accounts (e.g. Babel Express). Credentials are stored encrypted; passwords are never shown after save.',
          'اربط حسابات شركات الشحن (مثل Babel Express). تُخزَّن بيانات الاعتماد مشفّرة؛ لا تُعرض كلمات المرور بعد الحفظ.',
        ])}
      >
        {providersQuery.isLoading ? (
          <p className="text-sm text-text-muted">{t(['Loading…', 'جارٍ التحميل…'])}</p>
        ) : providersQuery.isError ? (
          <p className="text-sm text-status-danger-fg">{providersQuery.error.message}</p>
        ) : (providersQuery.data?.length ?? 0) === 0 ? (
          <p className="text-sm text-text-muted">
            {t(['No shipping providers configured.', 'لا توجد شركات شحن مُعدّة.'])}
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

      <FxRateCard canEdit={canEditPickup} />

      <PickupAddressCard canEdit={canEditPickup} />

      {(providersQuery.data ?? []).map((provider) => (
        <ProviderCard key={provider.code} provider={provider} canMutate={canMutate} />
      ))}
    </div>
  );
}

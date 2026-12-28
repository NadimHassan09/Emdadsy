import { useMemo, useEffect, useState } from 'react';
import type {
  ShippingProviderAdminView,
  ShippingRateError,
  ShippingRateQuote,
} from '../../api/shipping';
import { useAuth } from '../../auth/AuthContext';
import type { ShippingCurrency } from './carrier-shipping-form';
import { annotateQuotesForUi, CANNOT_COMPARE, cannotCompare, quotePriceText } from '../../lib/shipping-compare';
import { convertMoney, isSyrianPound } from '../../lib/money';
import { useManagedFxSnapshot } from '../../hooks/useManagedFxSnapshot';
import { isArabicUi, tr } from '../../lib/ui-text';
import { bilingualPart } from '../../../../shared/lib/bilingual';
import { moneyText } from '../../../../shared/lib/money-text';

const priceText = (amount: number, currency: string) => moneyText(amount, currency, isArabicUi() ? 'ar' : 'en');

/** The same price in the other currency, for comparison only; nothing without a rate. */
function equivalentText(quote: { price: number; currency: string }, rate: number): string | null {
  const other = isSyrianPound(quote.currency) ? 'USD' : 'SYP_NEW';
  const value = convertMoney(quote.price, quote.currency, other, rate);
  return value === null || quote.price <= 0 ? null : `≈ ${priceText(other === 'SYP_NEW' ? Math.round(value) : Number(value.toFixed(2)), other)}`;
}

function useQuoteAge(quotedAtMs: number | undefined): string | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!quotedAtMs) return;
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [quotedAtMs]);
  if (!quotedAtMs) return null;
  const diffMs = now - quotedAtMs;
  if (diffMs < 60_000) return tr('just now', 'الآن');
  const mins = Math.floor(diffMs / 60_000);
  return tr(`${mins} min ago`, `منذ ${mins} دقيقة`);
}

function etaLabel(quote: ShippingRateQuote): string {
  const min = quote.estimatedDeliveryMin;
  const max = quote.estimatedDeliveryMax;
  if (min != null && max != null && min !== max) {
    return tr(`${min} - ${max} days`, `${min} - ${max} أيام`);
  }
  const n = max ?? min ?? 3;
  return tr(`${Math.max(1, n - 1)} - ${n + 1} days`, `${Math.max(1, n - 1)} - ${n + 1} أيام`);
}

const NEAREST_HUB_LABEL = 'الأقرب إلى المشتري';

type Props = {
  providers: ShippingProviderAdminView[];
  quotes: ShippingRateQuote[];
  errors: ShippingRateError[];
  selectedCarrierId: string;
  selectedServiceId?: string;
  selectedHubId?: string;
  onSelect: (carrierId: string, serviceId?: string) => void;
  onSelectHub?: (carrierId: string, serviceId: string, hubId: string) => void;
  loading?: boolean;
  disabled?: boolean;
  emptyHint?: string | null;
  providersLoading?: boolean;
  /** The order's currency. On a lira order only a super admin reads dollars beside a lira price (D-160). */
  preferredCurrency?: ShippingCurrency;
  quotedAtMs?: number;
  onRefresh?: () => void;
};

export function ShippingCarrierCards({
  providers,
  quotes,
  errors,
  selectedCarrierId,
  selectedServiceId,
  selectedHubId,
  onSelect,
  onSelectHub,
  loading = false,
  disabled = false,
  emptyHint = null,
  providersLoading = false,
  preferredCurrency = 'USD',
  quotedAtMs,
  onRefresh,
}: Props) {
  // Sort by effective comparable cost (FX-aware), never raw cross-currency numbers
  const fx = useManagedFxSnapshot();
  const { user } = useAuth();
  const hidesDollars = isSyrianPound(preferredCurrency) && user?.role !== 'super_admin';
  const quoteAge = useQuoteAge(quotedAtMs);
  const sortedQuotes = useMemo(() => {
    if (loading) return [];
    const valid = quotes.filter((q) => q.available && Number.isFinite(q.price));
    return annotateQuotesForUi(valid, fx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotes, loading, fx.usdToSypRate, fx.source]);
  const unranked = cannotCompare(sortedQuotes, fx);
  const refused = loading ? [] : quotes.filter((q) => !q.available && q.unavailableReason);

  return (
    <div className="space-y-4">
      {/* Header with Title and Subtitle */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle/70 pb-2.5">
        <div>
          <div className="text-xs font-extrabold uppercase tracking-wider text-status-success-fg ">{tr('Carriers', 'الناقلون')}</div>
          {unranked ? (
            <p className="mt-0.5 text-xs text-status-warning-fg" data-testid="quotes-not-compared">{tr(CANNOT_COMPARE.en, CANNOT_COMPARE.ar)}</p>
          ) : (
          <p className="text-xs text-text-muted mt-0.5">{tr('Available shipping options for your shipment (sorted by price - lowest first).', 'خيارات الشحن المتاحة لشحنتك (مرتبة حسب السعر - الأقل أولًا).')}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {quoteAge && !loading ? (
            <div className="inline-flex items-center gap-1.5 rounded-full bg-status-warning-bg border border-status-warning-border px-2.5 py-1 text-xs text-status-warning-fg ">
              <i className="fa-regular fa-clock text-status-warning-fg" aria-hidden="true" />
              <span>{tr('Quoted ', 'وقت التسعير ')}{quoteAge}</span>
              {onRefresh ? (
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={loading || disabled}
                  className="ml-0.5 inline-flex items-center gap-1 rounded-md bg-status-warning-bg px-1.5 py-0.5 text-[10px] font-semibold text-status-warning-fg hover:bg-amber-200 disabled:opacity-50"
                  title={tr('Refresh carrier prices', 'تحديث أسعار الناقلين')}
                >
                  <i className="fa-solid fa-rotate text-[9px]" aria-hidden="true" />{tr('Refresh', 'تحديث')}</button>
              ) : null}
            </div>
          ) : null}
          <div className="inline-flex items-center gap-1.5 rounded-full bg-status-info-bg border border-status-info-border px-3 py-1 text-xs font-medium text-status-info-fg ">
            <i className="fa-solid fa-circle-info text-status-info-fg" aria-hidden="true" />
            <span>{tr('Showing options from all connected providers', 'عرض الخيارات من جميع المزوّدين المتصلين')}</span>
          </div>
        </div>
      </div>

      {/* Loading state */}
      {loading ? (
        <div className="flex items-center gap-3 rounded-xl border border-status-info-border bg-status-info-bg px-4 py-3 text-sm text-status-info-fg ">
          <i className="fa-solid fa-spinner fa-spin text-lg text-status-info-fg shrink-0" />
          <span>{tr('Updating carrier availability and prices from connected providers…', 'جارٍ تحديث توفر الناقلين وأسعارهم من المزوّدين المتصلين…')}</span>
        </div>
      ) : null}

      {/* Empty / Incomplete address hint */}
      {emptyHint && !loading ? (
        <p className="rounded-xl border border-border-subtle bg-surface-sunken px-4 py-3 text-sm text-text-body">
          {emptyHint}
        </p>
      ) : null}

      {/* Providers Loading */}
      {providersLoading ? (
        <div className="rounded-xl border border-border-subtle bg-surface-sunken px-4 py-4 text-sm text-text-body">
          <p className="font-medium">{tr('Loading carriers…', 'جارٍ تحميل الناقلين…')}</p>
        </div>
      ) : null}

      {/* No Connected Providers */}
      {!providersLoading && providers.length === 0 ? (
        <p className="rounded-xl border border-border-subtle bg-surface-sunken px-4 py-3 text-sm text-text-body">{tr('No connected carriers. Connect one under Carriers.', 'لا يوجد ناقلون متصلون. اربط أحدهم من صفحة الناقلين.')}</p>
      ) : null}

      {/* 3-Column Grid of Carrier Quotes */}
      {!loading && sortedQuotes.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {sortedQuotes.map((quote) => {
            const isSelected = selectedServiceId
              ? selectedServiceId === quote.serviceId
              : Boolean(
                  selectedCarrierId &&
                    selectedCarrierId === quote.carrierId &&
                    sortedQuotes.filter((q) => q.carrierId === selectedCarrierId).length === 1,
                );
            const isCheapest = Boolean(quote.isRecommended || quote.isCheapest);
            const eta = etaLabel(quote);
            const isBranch = quote.deliveryType === 'hub';

            return (
              <div
                key={quote.serviceId}
                onClick={() => !disabled && onSelect(quote.carrierId, quote.serviceId)}
                className={`relative flex flex-col justify-between rounded-2xl border p-4 transition-all duration-150 cursor-pointer select-none ${
                  isSelected
                    ? 'border-brand-500 bg-status-success-bg shadow-sm ring-1 ring-brand-500/30  '
                    : 'border-border-subtle bg-surface-card hover:border-border hover:shadow-sm'
                } ${disabled ? 'cursor-not-allowed opacity-60' : ''}`}
              >
                <div>
                  {/* Top Row: Logo + Carrier Name + Provider Badge | Price + Best Price */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      {quote.logoUrl ? (
                        <img
                          src={quote.logoUrl}
                          alt={quote.serviceName}
                          className="h-11 w-11 shrink-0 rounded-xl border border-border-subtle bg-surface-card object-contain p-1 shadow-2xs"
                        />
                      ) : (
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-surface-sunken text-status-success-fg ">
                          <i className="fa-solid fa-truck-fast text-lg" aria-hidden="true" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <h4
                          className="text-sm font-bold text-text-strong truncate"
                          title={quote.serviceName}
                        >
                          {quote.serviceName}
                        </h4>
                        <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                          <span className="text-[11px] text-text-muted">{tr('Provider:', 'المزوّد:')}</span>
                          <span className="inline-flex items-center rounded-md bg-status-info-bg border border-status-info-border px-1.5 py-0.5 text-[10px] font-semibold text-status-info-fg ">
                            {quote.providerName || quote.carrierName}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col items-end shrink-0">
                      {isCheapest ? (
                        <span className="mb-1 rounded-md bg-brand-600 px-2 py-0.5 text-[10px] font-bold text-white uppercase tracking-wide shadow-2xs">{tr('Best Price', 'أفضل سعر')}</span>
                      ) : null}
                      <div className="text-base sm:text-lg font-extrabold text-status-info-fg tabular-nums">
                        <bdi>{quotePriceText(quote, isArabicUi(), priceText)}</bdi>
                      </div>
                      {/* The same value in the other currency, for comparison only. */}
                      <div className="text-[10px] text-text-muted tabular-nums">
                        <bdi>{hidesDollars && isSyrianPound(quote.currency) ? null : equivalentText(quote, fx.usdToSypRate)}</bdi>
                      </div>
                    </div>
                  </div>

                  {/* Middle Section: Delivery Time & Service Features */}
                  <div className="mt-3.5 space-y-2 border-t border-border-subtle/60 pt-3">
                    <div className="text-xs text-text-muted">
                      <span>{tr('Est. delivery: ', 'التسليم المقدَّر: ')}{eta}</span>
                    </div>

                    {isBranch && quote.hubs && quote.hubs.length > 0 ? (
                      <div
                        className="pt-1"
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        <label className="mb-1 block text-[11px] font-semibold text-text-body">
                          فرع التسليم
                        </label>
                        <select
                          className="w-full rounded-lg border border-border-subtle bg-surface-card px-2 py-1.5 text-xs text-text-strong"
                          value={isSelected ? selectedHubId || '' : quote.nearestHubId || ''}
                          disabled={disabled}
                          onChange={(e) => {
                            const hubId = e.target.value;
                            onSelect(quote.carrierId, quote.serviceId);
                            onSelectHub?.(quote.carrierId, quote.serviceId, hubId);
                          }}
                        >
                          <option value="">
                            {quote.nearestHubDetermined
                              ? 'اختر الفرع'
                              : 'تعذر تحديد الأقرب — اختر الفرع'}
                          </option>
                          {quote.hubs.map((hub) => (
                            <option key={hub.id} value={hub.id}>
                              {hub.name}
                              {hub.nearest ? ` — ${NEAREST_HUB_LABEL}` : ''}
                            </option>
                          ))}
                        </select>
                        {!quote.nearestHubDetermined && quote.hubs.length > 1 ? (
                          <p className="mt-1 text-[11px] text-status-warning-fg ">
                            تعذر تحديد أقرب فرع للمشتري. اختر الفرع يدوياً قبل الإرسال.
                          </p>
                        ) : null}
                      </div>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-text-muted">
                      <span className="inline-flex items-center gap-1">
                        <i
                          className={`fa-solid ${isBranch ? 'fa-building' : 'fa-truck'} text-[10px] text-text-faint`}
                          aria-hidden="true"
                        />
                        <span>{isBranch ? 'استلام من الفرع' : 'توصيل منزلي'}</span>
                      </span>
                      <span className="text-border-subtle">•</span>
                      <span className="inline-flex items-center gap-1">
                        <i className="fa-solid fa-shield-halved text-[10px] text-text-faint" aria-hidden="true" />
                        <span>تتبع الشحنة</span>
                      </span>
                      <span className="text-border-subtle">•</span>
                      <span className="inline-flex items-center gap-1">
                        <i className="fa-solid fa-headset text-[10px] text-text-faint" aria-hidden="true" />
                        <span>دعم العملاء</span>
                      </span>
                    </div>
                  </div>
                </div>

                {/* Bottom Row: Selection Button / Indicator */}
                <div className="mt-4 pt-1">
                  <div
                    className={`flex items-center justify-center gap-2 rounded-xl py-2 px-3 text-xs font-semibold transition-colors ${
                      isSelected
                        ? 'bg-brand-600 text-white shadow-2xs'
                        : 'bg-surface-sunken text-text-body hover:bg-surface-hover hover:text-text-strong border border-border-subtle/50'
                    }`}
                  >
                    {isSelected ? (
                      <>
                        <i className="fa-solid fa-circle-check text-sm text-white" aria-hidden="true" />
                        <span>{tr('Selected', 'محددة')}</span>
                      </>
                    ) : (
                      <>
                        <i className="fa-regular fa-circle text-sm text-text-muted" aria-hidden="true" />
                        <span>{tr('Select', 'اختيار')}</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {/* When no quotes are returned but errors occurred from providers */}
      {!loading && sortedQuotes.length === 0 && !emptyHint && errors.length > 0 ? (
        <div className="rounded-xl border border-status-warning-border bg-status-warning-bg p-4 text-xs text-status-warning-fg ">
          <div className="font-semibold mb-1">{tr('Carrier Availability:', 'توفر الناقلين:')}</div>
          <ul className="list-disc list-inside space-y-1">
            {errors.map((err) => (
              <li key={err.carrierId}>
                <strong>{err.carrierName}:</strong> {err.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* A carrier that cannot take this order is named with its reason, so nobody looks for it. */}
      {refused.length > 0 ? (
        <div className="text-xs text-text-muted" data-testid="quotes-refused">
          <div className="font-semibold text-text-body">{tr('Not available for this order', 'غير متاحة لهذا الطلب')}</div>
          <ul className="mt-1 space-y-1">
            {refused.map((q) => (
              <li key={`${q.carrierId}:${q.serviceId}`}>
                <bdi className="font-medium text-text-body">{q.serviceName || q.carrierName}</bdi>: {bilingualPart(q.unavailableReason!, isArabicUi())}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Bottom Info Banner */}
      <div className="flex items-center gap-2.5 rounded-xl border border-status-info-border bg-status-info-bg p-3 text-xs text-status-info-fg ">
        <i className="fa-solid fa-circle-info text-sm text-status-info-fg shrink-0" aria-hidden="true" />
        <span>{unranked ? '' : tr('Prices are sorted from lowest to highest. ', 'الأسعار مرتبة من الأقل إلى الأعلى. ')}{tr('Shipping options are retrieved from all connected providers (Babel Express, Sila-SY.com, etc.).', 'تُجلب خيارات الشحن من جميع المزوّدين المتصلين (Babel Express وSila-SY.com وغيرها).')}</span>
      </div>
    </div>
  );
}

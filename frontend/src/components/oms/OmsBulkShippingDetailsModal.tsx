import { currencyFamily } from '../../lib/money';
import {
  activeHiddenFilterCount,
  canRemoveBulkRow,
  isManualRow,
  isRowWaitingForQuotes,
  ratesNotFetched,
  rowsNeedingRates,
  showRatesProgressBar,
} from '../../lib/bulk-shipping-loading';
import { useManagedFxSnapshot } from '../../hooks/useManagedFxSnapshot';
import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal } from '../Modal';
import { Button } from '../Button';
import { useToast } from '../ToastProvider';
import { OutboundApi, type OutboundOrder } from '../../api/outbound';
import { ShippingApi, type ShippingProviderAdminView, type ShippingRateQuote } from '../../api/shipping';
import { type OmsOrderDetail, type OmsOrderListItem } from '../../api/oms';
import { OmsOrderEditWindow } from './OmsOrderEditWindow';
import {
  buildCarrierShippingFormFromOrder,
  carrierFormToSavePayload,
  isBabelProvider,
  isPackingComplete,
  toBabelPartsFromCartons,
  totalCartonsWeightKg,
  type OrderProductCatalog,
  type ShippingCartonValue,
} from '../shipping/carrier-shipping-form';
import { OmsBulkCartonModal } from './OmsBulkCartonModal';
import { ShippedWaybillsDialog, useWaybillDownload, WaybillNote, type ConfirmFailure } from './ShippedWaybillsDialog';
import { manualShippingOffered, sentOrderIds, serverMessageIn } from '../../lib/oms-shipping-actions';
import { QK } from '../../constants/query-keys';
import {
  parseShipmentError,
  ShipmentErrorActions,
  type ShipmentFieldError,
} from '../shipping/ShipmentErrorActions';
import {
  mapPayerForCarrier,
  resolvePaymentModeFromPayer,
  type ShippingPaymentMode,
} from '../../lib/shipping-payer';
import {
  annotateQuotesForUi,
  applyQuoteCurrency,
  CANNOT_COMPARE,
  cannotCompare,
  buildClientDestinationKey,
  BULK_RATES_FETCH_CONCURRENCY,
  createClientQuoteFingerprint,
  filterQuotesByCompany,
  filterQuotesByDeliveryType,
  getClientFxSnapshot,
  isLockedAssignmentState,
  normalizeDeliveryType,
  quotePriceText,
  runPool,
  runProviderAwarePool,
  type AssignmentState,
  type ClientQuoteFingerprint,
  type DeliveryFilter,
  type ProviderCompanyFilter,
  type RateCurrencyFilter,
} from '../../lib/shipping-compare';
import { isArabicUi } from '../../lib/ui-text';
import { bilingualPart } from '../../../../shared/lib/bilingual';
import { moneyText } from '../../../../shared/lib/money-text';

type Props = {
  open: boolean;
  selectedOrders: OmsOrderListItem[];
  onClose: () => void;
  onSuccess: () => void;
  /** Owner 2026-12-11: orders removed from the window (✕) leave the page selection too (on close). */
  onRemoveOrders?: (orderIds: string[]) => void;
  isArabic?: boolean;
};

export type BulkCarrierQuote = {
  carrierId: string;
  serviceId: string;
  serviceName: string;
  carrierName: string;
  price: number;
  currency: string;
  prices?: Array<{ price: number; currency: string }>;
  preferredCurrency?: string | null;
  deliveryType: 'address' | 'hub';
  isCheapest: boolean;
  isRecommended: boolean;
  logoUrl?: string;
  comparableValueUsd?: number;
  available?: boolean;
  unavailableReason?: string;
  supportedCodCurrencies?: string[];
  hubs?: Array<{ id: string; name: string; nearest?: boolean }>;
  nearestHubId?: string | null;
  nearestHubDetermined?: boolean;
};

type BulkShippingRow = {
  orderId: string;
  outboundOrderId: string;
  companyId?: string;
  orderNumber: string;
  clientName: string;
  customerName: string;
  customerPhone: string;
  city: string;
  district: string;
  destinationAddress: string;
  total: string;
  outboundOrder?: OutboundOrder | null;
  quotesLoading: boolean;
  /** Incomplete address only — never per-provider unavailability. */
  quotesError?: string | null;
  allQuotes: BulkCarrierQuote[];
  quotes: BulkCarrierQuote[];
  selectedProviderCode: string;
  selectedServiceId: string;
  selectedCarrierName: string;
  selectedPrice?: number;
  selectedCurrency?: string;
  assignmentState: AssignmentState;
  status: 'pending' | 'sending' | 'success' | 'failed' | 'completed' | 'blocked' | 'skipped';
  awb?: string | null;
  errorMessage?: string | null;
  shippingError?: ShipmentFieldError | null;
  sentProviderCode: string;
  sentServiceId: string;
  paymentMode: ShippingPaymentMode;
  selectedPayer: 'sender' | 'receiver' | 'reseller';
  quoteFingerprint?: ClientQuoteFingerprint | null;
  selectedHubId?: string;
  packageType?: string;
  weightKg?: number;
  partsKey?: string;
  destinationKey?: string;
  cartons: ShippingCartonValue[];
  catalog: OrderProductCatalog[];
  /** True only when admin explicitly picked Manual. */
  explicitManual?: boolean;
  /** Owner 2026-12-11: carrier rates were asked for (they are never fetched on open). */
  ratesRequested?: boolean;
};

function applyFiltersAndRecommend(
  allQuotes: BulkCarrierQuote[],
  deliveryFilter: DeliveryFilter,
  companyFilter: ProviderCompanyFilter,
  currencyFilter: RateCurrencyFilter = 'all',
  preferredCurrency?: string | null,
  _collectionFilter: RateCurrencyFilter = 'all',
): BulkCarrierQuote[] {
  const offered = allQuotes.filter((q) => q.available !== false);
  const byCurrency = applyQuoteCurrency(offered, currencyFilter);
  const byDelivery = filterQuotesByDeliveryType(byCurrency, deliveryFilter).map((q) => ({
    ...q,
    deliveryType: normalizeDeliveryType(q.deliveryType),
    preferredCurrency: preferredCurrency ?? q.preferredCurrency ?? null,
  }));
  const byCompany = filterQuotesByCompany(byDelivery, companyFilter);
  return annotateQuotesForUi(
    byCompany,
    getClientFxSnapshot(),
  ).map((q) => ({
    ...q,
    deliveryType: normalizeDeliveryType(q.deliveryType),
    isCheapest: q.isCheapest,
    isRecommended: q.isRecommended,
  }));
}

function mapQuote(q: ShippingRateQuote): BulkCarrierQuote {
  return {
    carrierId: q.carrierId,
    serviceId: q.serviceId,
    serviceName: q.serviceName,
    carrierName: q.carrierName,
    price: q.price,
    currency: q.currency || 'USD',
    prices: q.prices,
    deliveryType: normalizeDeliveryType(q.deliveryType),
    isCheapest: Boolean(q.isCheapest),
    isRecommended: Boolean(q.isRecommended ?? q.isCheapest),
    logoUrl: q.logoUrl,
    available: q.available,
    unavailableReason: q.unavailableReason,
    hubs: q.hubs,
    nearestHubId: q.nearestHubId ?? null,
    nearestHubDetermined: Boolean(q.nearestHubDetermined),
    supportedCodCurrencies: q.supportedCodCurrencies,
  };
}

export function OmsBulkShippingDetailsModal({
  open,
  selectedOrders,
  onClose,
  onSuccess,
  onRemoveOrders,
  isArabic = isArabicUi(),
}: Props) {
  // Loads the admin-managed USD/SYP rate into the shared comparison snapshot.
  useManagedFxSnapshot();
  const toast = useToast();
  const qc = useQueryClient();
  const [rows, setRows] = useState<BulkShippingRow[]>([]);
  const [editingCartonsRow, setEditingCartonsRow] = useState<BulkShippingRow | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [isCompleting, setIsCompleting] = useState(false);
  // Client 2026-12-16: the orders just confirmed keep a waybill download after the window closes.
  const [shippedOrderIds, setShippedOrderIds] = useState<string[]>([]);
  const [confirmFailures, setConfirmFailures] = useState<ConfirmFailure[]>([]);
  const sentWaybills = useWaybillDownload(isArabic);
  const [deliveryFilter, setDeliveryFilter] = useState<DeliveryFilter>('mixed');
  const [companyFilter, setCompanyFilter] = useState<ProviderCompanyFilter>('auto');
  const [currencyFilter, setCurrencyFilter] = useState<RateCurrencyFilter>('all');
  const [collectionFilter, setCollectionFilter] = useState<RateCurrencyFilter>('all');
  const [payerFilter, setPayerFilter] = useState<'keep' | ShippingPaymentMode>('EMDAD_PAYS');
  const [ratesProgress, setRatesProgress] = useState<{
    total: number;
    done: number;
    startedAt: number;
    providerInFlight: Record<string, { name: string; count: number }>;
  } | null>(null);
  const [ratesClockMs, setRatesClockMs] = useState(() => Date.now());
  const quotesAbortRef = useRef<AbortController | null>(null);
  const deliveryFilterRef = useRef<DeliveryFilter>('mixed');
  const companyFilterRef = useRef<ProviderCompanyFilter>('auto');
  const currencyFilterRef = useRef<RateCurrencyFilter>('all');
  const collectionFilterRef = useRef<RateCurrencyFilter>('all');
  const payerFilterRef = useRef<'keep' | ShippingPaymentMode>('EMDAD_PAYS');
  const activeProvidersRef = useRef<ShippingProviderAdminView[]>([]);
  const prevOpenRef = useRef(false);
  const prevOrdersKeyRef = useRef('');
  // Owner 2026-12-11: removed rows, simpler filters, full order edit from a row.
  const removedRef = useRef<Set<string>>(new Set());
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [editOrderId, setEditOrderId] = useState<string | null>(null);
  const closeWindow = () => {
    const removed = [...removedRef.current];
    removedRef.current.clear();
    if (removed.length) onRemoveOrders?.(removed);
    onClose();
  };

  const providersQuery = useQuery({
    queryKey: ['shipping-providers-list'],
    queryFn: () => ShippingApi.listProviders(),
    enabled: open,
    staleTime: 60_000,
  });

  const activeProviders = useMemo(
    () => (providersQuery.data ?? []).filter((p: ShippingProviderAdminView) => p.enabled && p.connected),
    [providersQuery.data],
  );
  activeProvidersRef.current = activeProviders;

  const companyOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string }> = [
      { value: 'auto', label: isArabic ? 'تلقائي (الأرخص)' : 'Auto (cheapest)' },
      { value: 'manual', label: isArabic ? 'شحن يدوي (Manual)' : 'Manual shipping' },
    ];
    for (const p of activeProviders) {
      const displayName =
        p.code === 'SENA_EXPRESS'
          ? (isArabic ? 'شركة سينا (SENA Express)' : 'SENA Express')
          : (p.name || p.code);
      opts.push({ value: p.code, label: displayName });
    }
    // Common Sila courier labels that appear in serviceName
    for (const name of [
      'مسارات',
      'Masarat',
      'Tarabut',
      'ترابط',
      'Karam',
      'كرم',
      'DELIVEROO',
      'شركة سينا',
      'سينا',
      'SENA',
    ]) {
      if (!opts.some((o) => o.value.toUpperCase() === name.toUpperCase())) {
        opts.push({ value: name, label: name });
      }
    }
    return opts;
  }, [activeProviders, isArabic]);

  useEffect(() => {
    if (!ratesProgress || ratesProgress.done >= ratesProgress.total) return;
    const id = window.setInterval(() => setRatesClockMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [ratesProgress]);

  const eligibleOrders = useMemo(() => {
    return selectedOrders.filter((order) => {
      const outboundStatus = order.linkedOutboundOrder?.status;
      return (
        outboundStatus === 'waiting_for_shipping_method' ||
        outboundStatus === 'waiting_for_shipping_details'
      );
    });
  }, [selectedOrders]);

  const applyAssignmentFromQuotes = useCallback(
    (
      r: BulkShippingRow,
      annotated: BulkCarrierQuote[],
      company: ProviderCompanyFilter,
      keepUserPick: boolean,
    ): BulkShippingRow => {
      if (isLockedAssignmentState(r.assignmentState)) {
        return { ...r, quotes: annotated };
      }
      // Company filter = Manual → assign every open row to manual shipping.
      if (company.trim().toUpperCase() === 'MANUAL') {
        return {
          ...r,
          quotes: annotated,
          selectedProviderCode: 'manual',
          selectedServiceId: '',
          selectedCarrierName: isArabic ? 'شحن يدوي' : 'Manual',
          selectedPayer: mapPayerForCarrier(r.paymentMode, 'manual'),
          selectedPrice: undefined,
          selectedCurrency: undefined,
          assignmentState: 'USER_MODIFIED',
          explicitManual: true,
          status: 'pending',
          quoteFingerprint: null,
          errorMessage: null,
        };
      }

      // Keep a prior explicit Manual pick only under Auto (company filters override it).
      if (r.explicitManual && company === 'auto') {
        return {
          ...r,
          quotes: annotated,
          selectedProviderCode: 'manual',
          selectedServiceId: '',
          selectedCarrierName: isArabic ? 'شحن يدوي' : 'Manual',
          selectedPayer: mapPayerForCarrier(r.paymentMode, 'manual'),
          assignmentState: 'USER_MODIFIED',
          status: 'pending',
          errorMessage: null,
        };
      }

      if (company !== 'auto' && annotated.length === 0) {
        return {
          ...r,
          quotes: annotated,
          selectedProviderCode: '',
          selectedServiceId: '',
          selectedCarrierName: '',
          selectedPrice: undefined,
          selectedCurrency: undefined,
          assignmentState: 'BLOCKED',
          status: 'blocked',
          explicitManual: false,
          quoteFingerprint: null,
          errorMessage: isArabic
            ? 'الشركة المختارة غير متاحة لهذا الطلب — يمكنك اختيار شحن يدوي'
            : 'Selected company not available — Manual shipping is still available',
        };
      }

      if (keepUserPick && r.assignmentState === 'USER_MODIFIED') {
        const stillVisible = annotated.some(
          (q) =>
            q.available !== false &&
            q.serviceId === r.selectedServiceId &&
            q.carrierId === r.selectedProviderCode,
        );
        if (stillVisible) return { ...r, quotes: annotated, status: 'pending', errorMessage: null };
      }

      const selectable = annotated.filter((q) => q.available !== false);
      const cheapest = selectable.find((q) => q.isRecommended) || selectable[0];
      if (!cheapest) {
        return {
          ...r,
          quotes: annotated,
          selectedProviderCode: '',
          selectedServiceId: '',
          selectedCarrierName: '',
          selectedPrice: undefined,
          selectedCurrency: undefined,
          assignmentState: 'UNASSIGNED',
          status: 'pending',
          quoteFingerprint: null,
          errorMessage: null,
        };
      }

      const cheapestHasHubs = (cheapest.hubs?.length ?? 0) > 0;
      const validCheapestHub =
        cheapestHasHubs && cheapest.hubs?.some((h) => h.id === r.selectedHubId)
          ? r.selectedHubId
          : '';
      const resolvedCheapestHubId =
        cheapest.deliveryType === 'hub' && cheapestHasHubs
          ? validCheapestHub ||
            cheapest.nearestHubId ||
            (cheapest.hubs?.length === 1 ? cheapest.hubs[0].id : '') ||
            ''
          : '';

      return {
        ...r,
        quotes: annotated,
        selectedProviderCode: cheapest.carrierId,
        selectedServiceId: cheapest.serviceId,
        selectedCarrierName: cheapest.serviceName,
        selectedPayer: mapPayerForCarrier(r.paymentMode, cheapest.carrierId),
        selectedPrice: cheapest.price,
        selectedCurrency: cheapest.currency,
        assignmentState: company === 'auto' ? 'RECOMMENDED' : 'USER_MODIFIED',
        status: 'pending',
        errorMessage: null,
        selectedHubId: resolvedCheapestHubId,
        quoteFingerprint: createClientQuoteFingerprint({
          providerCode: cheapest.carrierId,
          serviceId: cheapest.serviceId,
          currency: cheapest.currency,
          amount: cheapest.price,
          deliveryType: cheapest.deliveryType,
          packageType: r.packageType || 'box',
          weightKg: r.packageType === 'envelope' ? 1 : r.weightKg || 1,
          destinationKey: r.destinationKey || '',
          partsKey: r.partsKey,
          hubId: resolvedCheapestHubId,
        }),
      };
    },
    [isArabic],
  );

  const reapplyFilters = useCallback(
    (
      delivery: DeliveryFilter,
      company: ProviderCompanyFilter,
      currency: RateCurrencyFilter,
      collection: RateCurrencyFilter = collectionFilterRef.current,
    ) => {
      deliveryFilterRef.current = delivery;
      companyFilterRef.current = company;
      currencyFilterRef.current = currency;
      collectionFilterRef.current = collection;
      setRows((prev) =>
        prev.map((r) => {
          if (isLockedAssignmentState(r.assignmentState)) return r;
          // Filter changes always re-select the cheapest under the new filter —
          // never keep a prior pick (that looked like "random" sticky selections).
          const annotated = applyFiltersAndRecommend(
            r.allQuotes,
            delivery,
            company,
            currency,
            null,
            collection,
          );
          return applyAssignmentFromQuotes(
            { ...r, explicitManual: false },
            annotated,
            company,
            false,
          );
        }),
      );
    },
    [applyAssignmentFromQuotes],
  );

  /**
   * Loads the rows' order details and, when `withQuotes`, the carrier rates (owner 2026-12-11: rates
   * only on demand). Same work as before, split so opening the window never calls the carriers.
   */
  const loadRows = async (
    targetRows: BulkShippingRow[],
    withQuotes: boolean,
    abortController: AbortController,
  ) => {
    // Coalesce identical destination/weight quotes across orders in this modal open.
    const quoteInflight = new Map<string, Promise<BulkCarrierQuote[]>>();
    const fetchTotal = targetRows.length;
    if (withQuotes && fetchTotal > 0) {
      setRatesProgress((prev) =>
        prev
          ? { ...prev, total: prev.total + fetchTotal }
          : { total: fetchTotal, done: 0, startedAt: Date.now(), providerInFlight: {} },
      );
    }

    const bumpProvider = (code: string, name: string, delta: number) => {
      setRatesProgress((prev) => {
        if (!prev) return prev;
        const cur = prev.providerInFlight[code] ?? { name, count: 0 };
        const nextCount = Math.max(0, cur.count + delta);
        const providerInFlight = { ...prev.providerInFlight };
        if (nextCount === 0) delete providerInFlight[code];
        else providerInFlight[code] = { name, count: nextCount };
        return { ...prev, providerInFlight };
      });
    };

    const markOrderDone = () => {
      setRatesProgress((prev) => {
        if (!prev) return prev;
        const done = Math.min(prev.total, prev.done + 1);
        return done >= prev.total ? null : { ...prev, done };
      });
    };

    await runPool(targetRows, BULK_RATES_FETCH_CONCURRENCY, async (row) => {
      if (abortController.signal.aborted) return;
      try {
        const outbound =
          withQuotes && row.outboundOrder ? row.outboundOrder : await OutboundApi.get(row.outboundOrderId);
        if (abortController.signal.aborted) return;

        const form = buildCarrierShippingFormFromOrder(outbound);
        const weightKg =
          form.packageType === 'envelope'
            ? 1
            : totalCartonsWeightKg(form.cartons, form.catalog) ||
              Number(outbound.shippingWeightKg) ||
              1;
        const parts = toBabelPartsFromCartons(form.cartons, form.catalog, form.packageType);
        const partsKey = (parts ?? []).map((p) => String(p.weight)).join(',');
        // D-147: the COD only, never the order total (which used to include our shipping fee).
        const codAmount = Number(outbound.codAmount) || undefined;

        const governorate = (form.city || outbound.city || row.city || '').trim();
        const city = (form.district || outbound.district || '').trim();
        const neighborhood = (form.addressLine1 || outbound.addressLine1 || '').trim();
        const destinationKey = buildClientDestinationKey({
          neighbourhoodId: outbound.babelNeighbourhoodId,
          governorate,
          city: city || governorate,
          neighborhood: neighborhood || city,
        });

        let allQuotes: BulkCarrierQuote[] = [];
        let addressError: string | null = null;

        if (!withQuotes) {
          // Details only: carrier rates are fetched on demand.
        } else if (!governorate) {
          addressError = isArabic ? 'العنوان غير مكتمل' : 'Incomplete address';
        } else {
          try {
            const payerMode: ShippingPaymentMode =
              payerFilterRef.current === 'keep'
                ? resolvePaymentModeFromPayer(form.shippingPayer)
                : payerFilterRef.current;
            // D-168: only a dollar order may be collected in another currency.
            const collectIn = form.codFixed ? 'all' : collectionFilterRef.current;
            const collectionCurrency = collectIn !== 'all' ? collectIn : form.currency;
            const collectionMode: 'all' | 'explicit' = collectIn === 'all' ? 'all' : 'explicit';
            const rateCurrency =
              currencyFilterRef.current === 'all' ? undefined : currencyFilterRef.current;
            const rateKey = JSON.stringify({
              packageType: form.packageType,
              weightKg: Math.max(weightKg, 0.1),
              parts: partsKey,
              codAmount: codAmount ?? null,
              neighbourhoodId: outbound.babelNeighbourhoodId ?? null,
              governorate,
              city: city || governorate,
              neighborhood: neighborhood || city,
              payerMode,
              collectionCurrency,
              collectionMode,
              rateCurrency: rateCurrency ?? null,
            });
            let pending = quoteInflight.get(rateKey);
            if (!pending) {
              pending = (async () => {
                const basePayload = {
                  packageType: form.packageType,
                  weightKg: Math.max(weightKg, 0.1),
                  pickupType: 'address' as const,
                  volumeCbm: 0,
                  governorate,
                  city: city || governorate,
                  neighborhood: neighborhood || city,
                  parts,
                  codAmount,
                  neighbourhoodId: outbound.babelNeighbourhoodId ?? undefined,
                  deliveryType: 'address' as const,
                  includeAllDeliveryTypes: true,
                  payer: mapPayerForCarrier(payerMode, null),
                  currency: collectionCurrency,
                  collectionMode: collectionMode as 'all' | 'explicit',
                  rateCurrency,
                };
                const providers = activeProvidersRef.current;
                // Per-provider calls so the UI can show which carrier is slow.
                if (providers.length === 0) {
                  const res = await ShippingApi.quoteRates(basePayload, abortController.signal);
                  return (res.quotes ?? [])
                    .filter((q: ShippingRateQuote) => Number.isFinite(q.price))
                    .map((q) =>
                      mapQuote({
                        ...q,
                        deliveryType: q.deliveryType || 'address',
                      }),
                    );
                }
                const chunks = await Promise.all(
                  providers.map(async (p) => {
                    const code = p.code.toUpperCase();
                    bumpProvider(code, p.name || p.code, +1);
                    try {
                      const res = await ShippingApi.quoteRates(
                        {
                          ...basePayload,
                          providerCode: p.code,
                          payer: mapPayerForCarrier(payerMode, p.code),
                        },
                        abortController.signal,
                      );
                      return (res.quotes ?? [])
                        .filter((q: ShippingRateQuote) => Number.isFinite(q.price))
                        .map((q) =>
                          mapQuote({
                            ...q,
                            deliveryType: q.deliveryType || 'address',
                          }),
                        );
                    } catch {
                      return [] as BulkCarrierQuote[];
                    } finally {
                      bumpProvider(code, p.name || p.code, -1);
                    }
                  }),
                );
                const byService = new Map<string, BulkCarrierQuote>();
                for (const list of chunks) {
                  for (const q of list) {
                    const key = q.serviceId || `${q.carrierId}:${q.deliveryType}:${q.price}`;
                    if (!byService.has(key)) byService.set(key, q);
                  }
                }
                return [...byService.values()];
              })();
              quoteInflight.set(rateKey, pending);
            }
            allQuotes = await pending;
          } catch (err: unknown) {
            if (abortController.signal.aborted) return;
            addressError =
              err instanceof Error
                ? err.message
                : isArabic
                  ? 'تعذر جلب الأسعار'
                  : 'Failed to fetch rates';
          }
        }

        if (abortController.signal.aborted) return;
        setRows((prev) =>
          prev.map((r) => {
            if (r.orderId !== row.orderId) return r;
            const rowPaymentMode: ShippingPaymentMode =
              payerFilterRef.current === 'keep'
                ? resolvePaymentModeFromPayer(form.shippingPayer)
                : payerFilterRef.current;
            const base: BulkShippingRow = {
              ...r,
              outboundOrder: outbound,
              paymentMode: rowPaymentMode,
              selectedPayer: mapPayerForCarrier(rowPaymentMode, r.selectedProviderCode),
              city: governorate || r.city,
              district: city,
              destinationAddress:
                [governorate, city, neighborhood].filter(Boolean).join(' - ') ||
                r.destinationAddress,
              quotesLoading: false,
              quotesError: addressError,
              allQuotes,
              packageType: form.packageType,
              weightKg,
              partsKey,
              destinationKey,
              cartons: form.cartons,
              catalog: form.catalog,
              ratesRequested: withQuotes ? true : r.ratesRequested,
            };
            if (!withQuotes) return { ...base, quotes: [] };
            if (isLockedAssignmentState(r.assignmentState)) {
              return {
                ...base,
                quotes: applyFiltersAndRecommend(
                  allQuotes,
                  deliveryFilterRef.current,
                  companyFilterRef.current,
                  currencyFilterRef.current,
                  null,
                  collectionFilterRef.current,
                ),
              };
            }
            const annotated = applyFiltersAndRecommend(
              allQuotes,
              deliveryFilterRef.current,
              companyFilterRef.current,
              currencyFilterRef.current,
              null,
              collectionFilterRef.current,
            );
            return applyAssignmentFromQuotes(base, annotated, companyFilterRef.current, false);
          }),
        );
      } catch (err: unknown) {
        if (abortController.signal.aborted) return;
        setRows((prev) =>
          prev.map((r) =>
            r.orderId === row.orderId
              ? {
                  ...r,
                  quotesLoading: false,
                  quotesError:
                    err instanceof Error
                      ? err.message
                      : isArabic
                        ? 'فشل تحميل بيانات الطلب'
                        : 'Failed to load order',
                }
              : r,
          ),
        );
      } finally {
        if (withQuotes && !abortController.signal.aborted) markOrderDone();
      }
    });
  };
  const loadRowsRef = useRef(loadRows);
  loadRowsRef.current = loadRows;

  const ratesController = () => {
    const cur = quotesAbortRef.current;
    if (cur && !cur.signal.aborted) return cur;
    const next = new AbortController();
    quotesAbortRef.current = next;
    return next;
  };

  /** "Fetch carrier rates": for every open row, or for one row. */
  const fetchRatesFor = (targets: BulkShippingRow[]) => {
    const list = rowsNeedingRates(targets);
    if (!list.length) return;
    const ids = new Set(list.map((t) => t.orderId));
    setRows((prev) =>
      prev.map((r) =>
        ids.has(r.orderId) ? { ...r, quotesLoading: true, ratesRequested: true, quotesError: null } : r,
      ),
    );
    void loadRows(list, true, ratesController());
  };

  const handleRemoveRow = (orderId: string) => {
    removedRef.current.add(orderId);
    setRows((prev) => prev.filter((r) => r.orderId !== orderId));
  };

  /** After a full edit: show the new contact/total, reload the order details; rates must be fetched again. */
  const handleOrderEdited = (order: OmsOrderDetail) => {
    const target = rows.find((r) => r.orderId === order.id);
    if (!target) return;
    if (target.status === 'success') {
      // Already sent to the carrier: only the shown details change, the result stays.
      setRows((prev) =>
        prev.map((r) =>
          r.orderId === order.id
            ? { ...r, customerName: order.recipientName ?? r.customerName, customerPhone: order.recipientPhone ?? r.customerPhone, city: order.city ?? r.city }
            : r,
        ),
      );
      return;
    }
    const keepChoice = isLockedAssignmentState(target.assignmentState) || isManualRow(target);
    const next: BulkShippingRow = {
      ...target,
      customerName: order.recipientName ?? target.customerName,
      customerPhone: order.recipientPhone ?? target.customerPhone,
      city: order.city ?? target.city,
      total: moneyText(order.total, order.currency, isArabic ? 'ar' : 'en'),
      outboundOrder: undefined,
      quotesLoading: Boolean(target.outboundOrderId),
      ratesRequested: false,
      allQuotes: [],
      quotes: [],
      ...(keepChoice
        ? {}
        : {
            selectedProviderCode: '',
            selectedServiceId: '',
            selectedCarrierName: '',
            selectedPrice: undefined,
            selectedCurrency: undefined,
            quoteFingerprint: null,
            assignmentState: 'UNASSIGNED' as AssignmentState,
            status: 'pending' as const,
          }),
    };
    setRows((prev) => prev.map((r) => (r.orderId === order.id ? next : r)));
    if (next.outboundOrderId) void loadRows([next], false, ratesController());
    void qc.invalidateQueries({ queryKey: QK.omsOrders });
  };

  useEffect(() => {
    if (!open) {
      quotesAbortRef.current?.abort();
      prevOpenRef.current = false;
      return;
    }

    const ordersKey = eligibleOrders.map((o) => o.id).sort().join(',');
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = true;

    // Do not reset rows if the modal was already open and the order IDs have not changed
    if (wasOpen && prevOrdersKeyRef.current === ordersKey) {
      return;
    }
    prevOrdersKeyRef.current = ordersKey;

    const abortController = new AbortController();
    quotesAbortRef.current = abortController;

    const initialRows: BulkShippingRow[] = eligibleOrders.map((order) => {
      const outboundId = order.outboundOrderId ?? order.linkedOutboundOrder?.id ?? '';
      const existingAwb =
        order.trackingNumber?.trim() ||
        order.linkedOutboundOrder?.trackingNumber?.trim() ||
        null;
      // Confirmed ONLY when a real AWB already exists — never because shippingMethod defaults to manual.
      const hasAwb = Boolean(existingAwb);
      const priorCarrierCode =
        order.linkedOutboundOrder?.shippingProviderCode ||
        (order.shippingMethod === 'carrier' ? (order as { shippingProviderCode?: string }).shippingProviderCode : '') ||
        '';
      const priorCarrier = priorCarrierCode ? priorCarrierCode.toUpperCase() : '';

      const storedPayer = (order as { shippingPayer?: string }).shippingPayer;
      const orderPaymentMode = resolvePaymentModeFromPayer(storedPayer);
      const rowPaymentMode: ShippingPaymentMode =
        payerFilterRef.current === 'keep' ? orderPaymentMode : payerFilterRef.current;
      const effectiveCarrier = hasAwb ? priorCarrier || '' : '';
      const initialPayer = mapPayerForCarrier(rowPaymentMode, effectiveCarrier);

      return {
        orderId: order.id,
        outboundOrderId: outboundId,
        companyId: order.companyId,
        orderNumber: order.orderNumber,
        clientName: order.company?.name ?? '—',
        customerName: order.recipientName ?? '—',
        customerPhone: order.recipientPhone ?? '—',
        city: order.city ?? '—',
        district: '',
        destinationAddress: order.city ?? '—',
        total: moneyText(order.total, order.currency, isArabic ? 'ar' : 'en'),
        quotesLoading: Boolean(outboundId),
        quotesError: outboundId
          ? null
          : isArabic
            ? 'لا يوجد طلب مستودع مرتبط'
            : 'No linked outbound order',
        allQuotes: [],
        quotes: [],
        selectedProviderCode: hasAwb ? priorCarrier || '' : '',
        selectedServiceId: '',
        selectedCarrierName: hasAwb ? order.shippingCarrierName || order.carrier || '' : '',
        assignmentState: hasAwb ? 'CONFIRMED' : 'UNASSIGNED',
        status: hasAwb ? 'success' : 'pending',
        awb: existingAwb,
        sentProviderCode: hasAwb ? priorCarrier : '',
        sentServiceId: '',
        paymentMode: rowPaymentMode,
        selectedPayer: initialPayer,
        errorMessage: null,
        explicitManual: false,
        cartons: [],
        catalog: [],
        ratesRequested: false,
      };
    });

    setRows(initialRows);
    setIsSending(false);
    setIsCompleting(false);
    setDeliveryFilter('mixed');
    setCompanyFilter('auto');
    deliveryFilterRef.current = 'mixed';
    companyFilterRef.current = 'auto';

    removedRef.current.clear();
    setShowMoreFilters(false);
    // Owner 2026-12-11: only the order details load here (our own server). Carrier rates load when
    // someone clicks "Fetch carrier rates" (all rows) or the row's own button: 100 manual orders must
    // not call every carrier.
    setRatesProgress(null);
    void loadRowsRef.current(
      initialRows.filter((row) => Boolean(row.outboundOrderId)),
      false,
      abortController,
    );

    return () => {
      abortController.abort();
      setRatesProgress(null);
    };
    // Only opening and the set of orders restart this: a re-run aborts in-flight loads (its cleanup)
    // and then returns early, so a dependency like the providers list arriving must not trigger it.
    // The loader reads providers and filters through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, eligibleOrders.map((order) => order.id).sort().join(',')]);

  const softSaveAssignment = async (row: BulkShippingRow) => {
    if (!row.outboundOrderId || !row.selectedProviderCode || row.selectedProviderCode === 'manual') {
      return;
    }
    if (row.assignmentState === 'BLOCKED' || row.assignmentState === 'UNASSIGNED') return;
    try {
      const outbound = row.outboundOrder ?? (await OutboundApi.get(row.outboundOrderId));
      const form = buildCarrierShippingFormFromOrder(outbound);
      if (row.cartons && row.cartons.length > 0) {
        form.cartons = row.cartons;
        form.packageCount = String(row.cartons.length);
      }
      form.shippingProviderCode = row.selectedProviderCode;
      form.shippingServiceId = row.selectedServiceId;
      form.shippingHubId = row.selectedHubId || '';
      const picked = row.quotes.find((q) => q.serviceId === row.selectedServiceId);
      if (picked?.deliveryType) form.deliveryType = picked.deliveryType;
      form.shippingPayer = mapPayerForCarrier(row.paymentMode, row.selectedProviderCode);
      const payload = carrierFormToSavePayload(form);
      delete payload.currency;

      await OutboundApi.saveShippingDetails(
        row.outboundOrderId,
        {
          ...payload,
          shippingMethod: 'carrier',
          shippingProviderCode: row.selectedProviderCode,
          shippingServiceId: row.selectedServiceId || null,
          shippingQuotedPrice: row.selectedPrice ?? null,
          shippingQuotedCurrency: row.selectedCurrency ?? null,
          codCollectionCurrency:
            form.codFixed || collectionFilterRef.current === 'all' ? null : collectionFilterRef.current,
        } as Parameters<typeof OutboundApi.saveShippingDetails>[1],
        outbound.companyId,
      );
    } catch {
      /* soft-save best-effort for batch analysis */
    }
  };

  const handleDeliveryFilterChange = (filter: DeliveryFilter) => {
    setDeliveryFilter(filter);
    reapplyFilters(filter, companyFilter, currencyFilter);
  };

  const handleCompanyFilterChange = (filter: ProviderCompanyFilter) => {
    setCompanyFilter(filter);
    reapplyFilters(deliveryFilter, filter, currencyFilter);
  };

  const handleCurrencyFilterChange = (filter: RateCurrencyFilter) => {
    setCurrencyFilter(filter);
    reapplyFilters(deliveryFilter, companyFilter, filter, collectionFilter);
  };

  const handleCollectionFilterChange = (filter: RateCurrencyFilter) => {
    setCollectionFilter(filter);
    reapplyFilters(deliveryFilter, companyFilter, currencyFilter, filter);
  };

  const handlePayerFilterChange = (filter: 'keep' | ShippingPaymentMode) => {
    payerFilterRef.current = filter;
    setPayerFilter(filter);
    if (filter === 'keep') return;
    setRows((prev) =>
      prev.map((r) =>
        isLockedAssignmentState(r.assignmentState)
          ? r
          : {
              ...r,
              paymentMode: filter,
              selectedPayer: mapPayerForCarrier(filter, r.selectedProviderCode),
            },
      ),
    );
  };

  const handleSelectQuote = (orderId: string, quote: BulkCarrierQuote) => {
    if (quote.available === false) return;
    setRows((prev) =>
      prev.map((r) => {
        if (r.orderId !== orderId || isLockedAssignmentState(r.assignmentState)) return r;
        const quoteHasHubs = (quote.hubs?.length ?? 0) > 0;
        const validQuoteHub =
          quoteHasHubs && quote.hubs?.some((h) => h.id === r.selectedHubId)
            ? r.selectedHubId
            : '';
        const resolvedQuoteHubId =
          quote.deliveryType === 'hub' && quoteHasHubs
            ? validQuoteHub ||
              quote.nearestHubId ||
              (quote.hubs?.length === 1 ? quote.hubs[0].id : '') ||
              ''
            : '';

        const next: BulkShippingRow = {
          ...r,
          selectedProviderCode: quote.carrierId,
          selectedServiceId: quote.serviceId,
          selectedCarrierName: quote.serviceName,
          selectedPayer: mapPayerForCarrier(r.paymentMode, quote.carrierId),
          selectedPrice: quote.price,
          selectedCurrency: quote.currency,
          assignmentState: 'USER_MODIFIED',
          explicitManual: false,
          status: 'pending',
          awb: null,
          errorMessage: null,
          selectedHubId: resolvedQuoteHubId,
          quoteFingerprint: createClientQuoteFingerprint({
            providerCode: quote.carrierId,
            serviceId: quote.serviceId,
            currency: quote.currency,
            amount: quote.price,
            deliveryType: quote.deliveryType,
            packageType: r.packageType || 'box',
            weightKg: r.packageType === 'envelope' ? 1 : r.weightKg || 1,
            destinationKey: r.destinationKey || '',
            partsKey: r.partsKey,
            hubId: resolvedQuoteHubId,
          }),
        };
        void softSaveAssignment(next);
        return next;
      }),
    );
  };

  const handleSelectHub = async (orderId: string, quote: BulkCarrierQuote, hubId: string) => {
    const current = rows.find((r) => r.orderId === orderId);
    if (!current || isLockedAssignmentState(current.assignmentState) || isSending) return;
    setRows((prev) =>
      prev.map((r) =>
        r.orderId === orderId
          ? {
              ...r,
              selectedProviderCode: quote.carrierId,
              selectedServiceId: quote.serviceId,
              selectedPayer: mapPayerForCarrier(r.paymentMode, quote.carrierId),
              selectedHubId: hubId,
              quoteFingerprint: null,
              quotesLoading: true,
              quotesError: null,
              status: 'pending',
            }
          : r,
      ),
    );
    try {
      const outbound = current.outboundOrder ?? (await OutboundApi.get(current.outboundOrderId));
      const form = buildCarrierShippingFormFromOrder(outbound);
      const res = await ShippingApi.quoteRates({
        packageType: form.packageType,
        weightKg: Math.max(current.weightKg || 0.1, 0.1),
        deliveryType: 'hub',
        pickupType: 'address',
        governorate: current.city,
        city: current.district || current.city,
        neighborhood: current.destinationAddress || current.district,
        providerCode: quote.carrierId,
        hubId,
        neighbourhoodId: outbound.babelNeighbourhoodId ?? undefined,
      });
      const nextQuote =
        (res.quotes ?? []).find((q) => q.serviceId === quote.serviceId) ?? res.quotes?.[0];
      if (!nextQuote || nextQuote.available === false) {
        throw new Error(
          isArabic
            ? 'تعذر تحديث سعر الفرع. أكّد الاختيار قبل الإرسال.'
            : 'Hub quote failed. Confirm a hub before sending.',
        );
      }
      const mapped = mapQuote(nextQuote);
      setRows((prev) =>
        prev.map((r) => {
          if (r.orderId !== orderId) return r;
          const patchQuote = (q: BulkCarrierQuote) =>
            q.serviceId === quote.serviceId
              ? { ...q, price: mapped.price, currency: mapped.currency, hubs: q.hubs ?? mapped.hubs }
              : q;
          const next: BulkShippingRow = {
            ...r,
            quotesLoading: false,
            allQuotes: r.allQuotes.map(patchQuote),
            quotes: r.quotes.map(patchQuote),
            selectedHubId: hubId,
            selectedPrice: mapped.price,
            selectedCurrency: mapped.currency,
            quotesError: null,
            status: 'pending',
            quoteFingerprint: createClientQuoteFingerprint({
              providerCode: quote.carrierId,
              serviceId: quote.serviceId,
              currency: mapped.currency,
              amount: mapped.price,
              deliveryType: 'hub',
              packageType: r.packageType || 'box',
              weightKg: r.packageType === 'envelope' ? 1 : r.weightKg || 1,
              destinationKey: r.destinationKey || '',
              partsKey: r.partsKey,
              hubId,
            }),
          };
          void softSaveAssignment(next);
          return next;
        }),
      );
    } catch (err) {
      setRows((prev) =>
        prev.map((r) =>
          r.orderId === orderId
            ? {
                ...r,
                quotesLoading: false,
                quoteFingerprint: null,
                quotesError:
                  err instanceof Error
                    ? err.message
                    : isArabic
                      ? 'تعذر تحديث سعر الفرع'
                      : 'Hub quote failed',
                status: 'blocked',
              }
            : r,
        ),
      );
    }
  };

  const handleToggleQuoteCurrency = (
    orderId: string,
    quote: BulkCarrierQuote,
    currency: 'USD' | 'SYP',
  ) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.orderId !== orderId || isLockedAssignmentState(r.assignmentState)) return r;
        const updatedAll = r.allQuotes.map((q) =>
          q.serviceId === quote.serviceId
            ? {
                ...q,
                preferredCurrency: currency,
                ...(q.prices?.find((p) => p.currency.toUpperCase() === currency)
                  ? {
                      price: q.prices.find((p) => p.currency.toUpperCase() === currency)!.price,
                      currency,
                    }
                  : {}),
              }
            : q,
        );
        const annotated = applyFiltersAndRecommend(
          updatedAll,
          deliveryFilter,
          companyFilter,
          currencyFilter,
          currency,
          collectionFilterRef.current,
        );
        const selected = annotated.find((q) => q.serviceId === quote.serviceId) || quote;
        const next: BulkShippingRow = {
          ...r,
          allQuotes: updatedAll,
          quotes: annotated,
          selectedProviderCode: selected.carrierId,
          selectedServiceId: selected.serviceId,
          selectedCarrierName: selected.serviceName,
          selectedPayer: mapPayerForCarrier(r.paymentMode, selected.carrierId),
          selectedPrice: selected.price,
          selectedCurrency: currency,
          assignmentState: 'USER_MODIFIED',
          explicitManual: false,
          status: 'pending',
        };
        void softSaveAssignment(next);
        return next;
      }),
    );
  };

  const handleSelectManual = (orderId: string) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.orderId !== orderId || isLockedAssignmentState(r.assignmentState)) return r;
        return {
          ...r,
          selectedProviderCode: 'manual',
          selectedServiceId: '',
          selectedCarrierName: 'Manual',
          selectedPayer: mapPayerForCarrier(r.paymentMode, 'manual'),
          selectedPrice: undefined,
          selectedCurrency: undefined,
          assignmentState: 'USER_MODIFIED',
          explicitManual: true,
          status: 'pending',
          awb: null,
          errorMessage: null,
          quoteFingerprint: null,
        };
      }),
    );
  };

  const handleReopenAssignment = (orderId: string) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.orderId !== orderId || r.assignmentState !== 'CONFIRMED') return r;
        return { ...r, assignmentState: 'USER_MODIFIED', status: 'pending' };
      }),
    );
  };

  const handleSaveCartons = (newCartons: ShippingCartonValue[]) => {
    if (!editingCartonsRow) return;
    const orderId = editingCartonsRow.orderId;
    const row = rows.find((r) => r.orderId === orderId);
    if (!row) return;

    const newWeightKg = totalCartonsWeightKg(newCartons, row.catalog);
    const parts = toBabelPartsFromCartons(
      newCartons,
      row.catalog,
      (row.packageType as 'box' | 'envelope') || 'box',
    );
    const partsKey = parts.map((p) => String(p.weight)).join(',');

    const updatedRow: BulkShippingRow = {
      ...row,
      cartons: newCartons,
      weightKg: newWeightKg,
      partsKey,
      quoteFingerprint: createClientQuoteFingerprint({
        providerCode: row.selectedProviderCode,
        serviceId: row.selectedServiceId,
        currency: row.selectedCurrency || 'USD',
        amount: row.selectedPrice ?? 0,
        deliveryType:
          row.quotes.find((q) => q.serviceId === row.selectedServiceId)?.deliveryType || 'address',
        packageType: row.packageType || 'box',
        weightKg: row.packageType === 'envelope' ? 1 : newWeightKg,
        destinationKey: row.destinationKey || '',
        partsKey,
        hubId: row.selectedHubId || '',
      }),
    };

    setRows((prev) => prev.map((r) => (r.orderId === orderId ? updatedRow : r)));
    setEditingCartonsRow(null);

    void softSaveAssignment(updatedRow);

    toast.success(
      isArabic
        ? `تم حفظ وتوزيع الطرود (${newCartons.length} طرد) للطلب ${row.orderNumber}`
        : `Packages (${newCartons.length}) updated for order ${row.orderNumber}`,
    );
  };

  // Soft-save only explicit user selections once quotes settle (not auto-recommendations)
  useEffect(() => {
    if (!open) return;
    const ready = rows.filter(
      (r) =>
        !r.quotesLoading &&
        r.assignmentState === 'USER_MODIFIED' &&
        r.selectedProviderCode &&
        r.selectedProviderCode !== 'manual',
    );
    for (const r of ready.slice(0, 50)) {
      void softSaveAssignment(r);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional settle pass
  }, [open, rows.filter((r) => !r.quotesLoading).length]);

  const successCount = rows.filter((r) => r.status === 'success' || r.status === 'completed').length;
  const failedRows = rows.filter((r) => r.status === 'failed');
  const blockedCount = rows.filter((r) => r.assignmentState === 'BLOCKED').length;
  const unassignedCount = rows.filter((r) => r.assignmentState === 'UNASSIGNED').length;

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  const sendOneRow = async (
    updatedRows: BulkShippingRow[],
    rowIndex: number,
    opts?: { acknowledgeNoExternalShipment?: boolean },
  ) => {
    const target = updatedRows[rowIndex];
    if (
      target.assignmentState === 'BLOCKED' ||
      target.assignmentState === 'UNASSIGNED' ||
      target.assignmentState === 'CONFIRMED'
    ) {
      if (target.assignmentState !== 'CONFIRMED') target.status = 'skipped';
      setRows([...updatedRows]);
      return;
    }
    if (!target.outboundOrderId) {
      target.status = 'failed';
      target.errorMessage = isArabic ? 'لا يوجد طلب مستودع مرتبط' : 'No linked outbound order';
      setRows([...updatedRows]);
      return;
    }
    if (!target.selectedProviderCode) {
      target.status = 'skipped';
      setRows([...updatedRows]);
      return;
    }

    if (
      isBabelProvider(target.selectedProviderCode) &&
      !isPackingComplete(target.cartons || [], target.catalog || [])
    ) {
      target.status = 'failed';
      target.errorMessage = isArabic
        ? 'يجب تحديد عدد الطرود وتوزيع كافة المنتجات عليها قبل إرسال شحنة بابل'
        : 'All products must be distributed into packages before sending with Babel Express';
      setRows([...updatedRows]);
      return;
    }

    if (isRowWaitingForQuotes(target)) {
      target.status = 'failed';
      target.errorMessage = isArabic
        ? 'جاري تحديث سعر الشحن. يرجى الانتظار وتأكيد السعر الجديد قبل الإرسال.'
        : 'Quote is refreshing. Please wait and confirm the new rate before sending.';
      setRows([...updatedRows]);
      return;
    }

    const selectedQuote = target.quotes.find((q) => q.serviceId === target.selectedServiceId);
    const isHubDelivery = selectedQuote?.deliveryType === 'hub';
    const hubRequired = isHubDelivery && (selectedQuote?.hubs?.length ?? 0) > 0;
    if (hubRequired && !target.selectedHubId) {
      if (selectedQuote?.nearestHubId) {
        target.selectedHubId = selectedQuote.nearestHubId;
      } else if (selectedQuote?.hubs?.length === 1) {
        target.selectedHubId = selectedQuote.hubs[0].id;
      } else {
        target.status = 'failed';
        target.errorMessage = isArabic
          ? 'يرجى اختيار فرع التسليم قبل الإرسال'
          : 'Please select a delivery hub before sending';
        setRows([...updatedRows]);
        return;
      }
    }

    target.status = 'sending';
    setRows([...updatedRows]);

    const maxAttempts = 3;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const outbound = target.outboundOrder ?? (await OutboundApi.get(target.outboundOrderId));
        const existingCreated = (outbound.carrierShipments ?? []).find(
          (s) =>
            !s.supersededAt &&
            s.status === 'created' &&
            Boolean(s.externalAwb) &&
            s.providerCode === target.selectedProviderCode,
        );
        if (existingCreated && target.selectedProviderCode !== 'manual') {
          target.status = 'success';
          target.awb = existingCreated.externalAwb || outbound.trackingNumber || 'Success';
          target.sentProviderCode = target.selectedProviderCode;
          target.sentServiceId = target.selectedServiceId;
          target.errorMessage = null;
          setRows([...updatedRows]);
          return;
        }

        const form = buildCarrierShippingFormFromOrder(outbound);
        if (target.cartons && target.cartons.length > 0) {
          form.cartons = target.cartons;
          form.packageCount = String(target.cartons.length);
        }
        form.shippingProviderCode = target.selectedProviderCode;
        form.shippingServiceId = target.selectedServiceId;
        form.shippingHubId = target.selectedHubId || '';
        const selectedQuote = target.quotes.find((q) => q.serviceId === target.selectedServiceId);
        if (selectedQuote?.deliveryType) form.deliveryType = selectedQuote.deliveryType;
        form.shippingPayer = mapPayerForCarrier(target.paymentMode, target.selectedProviderCode);

        const payload = carrierFormToSavePayload(form);
        delete payload.currency;
        await OutboundApi.saveShippingDetails(
          target.outboundOrderId,
          {
            ...payload,
            shippingMethod:
              target.selectedProviderCode === 'manual' ? ('manual' as const) : ('carrier' as const),
            shippingProviderCode:
              target.selectedProviderCode === 'manual' ? null : target.selectedProviderCode,
            shippingServiceId:
              target.selectedProviderCode === 'manual' ? null : target.selectedServiceId || null,
            shippingQuotedPrice: target.selectedPrice ?? null,
            shippingQuotedCurrency: target.selectedCurrency ?? null,
            codCollectionCurrency:
              form.codFixed || collectionFilterRef.current === 'all' ? null : collectionFilterRef.current,
          } as Parameters<typeof OutboundApi.saveShippingDetails>[1],
          outbound.companyId,
        );

        if (target.selectedProviderCode === 'manual') {
          target.status = 'success';
          target.awb = null;
          target.sentProviderCode = 'manual';
          target.sentServiceId = '';
          target.errorMessage = null;
          setRows([...updatedRows]);
          return;
        }

        const weightForFp =
          form.packageType === 'envelope'
            ? 1
            : target.weightKg || totalCartonsWeightKg(form.cartons, form.catalog) || 1;

        const isFpHubFresh =
          Boolean(target.quoteFingerprint) &&
          (form.deliveryType !== 'hub' ||
            (target.quoteFingerprint?.hubId || '').trim() === (target.selectedHubId || '').trim());

        const fingerprint =
          isFpHubFresh && target.quoteFingerprint
            ? target.quoteFingerprint
            : (target.selectedPrice != null
              ? createClientQuoteFingerprint({
                  providerCode: target.selectedProviderCode,
                  serviceId: target.selectedServiceId,
                  currency: target.selectedCurrency || 'USD',
                  amount: target.selectedPrice,
                  deliveryType: form.deliveryType,
                  packageType: form.packageType,
                  weightKg: weightForFp,
                  destinationKey: target.destinationKey || '',
                  partsKey: target.partsKey,
                  hubId: target.selectedHubId || '',
                })
              : null);

        const sentOrder = await OutboundApi.sendShippingDetails(
          target.outboundOrderId,
          outbound.companyId,
          {
            ...(fingerprint ? { quoteFingerprint: fingerprint } : {}),
            ...(opts?.acknowledgeNoExternalShipment
              ? { acknowledgeNoExternalShipment: true }
              : {}),
          },
        );
        const createdShipment = (sentOrder.carrierShipments ?? []).find(
          (s) =>
            !s.supersededAt &&
            s.status === 'created' &&
            s.providerCode === target.selectedProviderCode,
        );

        target.status = 'success';
        target.awb = createdShipment?.externalAwb || sentOrder.trackingNumber || 'Success';
        target.sentProviderCode = target.selectedProviderCode;
        target.sentServiceId = target.selectedServiceId;
        target.errorMessage = null;
        target.outboundOrder = sentOrder;
        setRows([...updatedRows]);
        return;
      } catch (err: unknown) {
        const message =
          err instanceof Error ? err.message : isArabic ? 'فشل إرسال الشحنة' : 'Send failed';
        const shippingError = parseShipmentError(err, message);
        const transient =
          shippingError.retrySafe &&
          /rate limit|timeout|temporar|429|503|ECONNRESET|network/i.test(message);
        if (transient && attempt < maxAttempts - 1) {
          await sleep(400 * Math.pow(2, attempt));
          try {
            const check = await OutboundApi.get(target.outboundOrderId);
            const created = (check.carrierShipments ?? []).find(
              (s) =>
                !s.supersededAt &&
                s.status === 'created' &&
                s.providerCode === target.selectedProviderCode,
            );
            if (created) {
              target.status = 'success';
              target.awb = created.externalAwb || check.trackingNumber || 'Success';
              target.sentProviderCode = target.selectedProviderCode;
              target.sentServiceId = target.selectedServiceId;
              target.errorMessage = null;
              setRows([...updatedRows]);
              return;
            }
          } catch {
            /* retry */
          }
          continue;
        }
        target.status = 'failed';
        target.errorMessage = message;
        target.shippingError = shippingError;
        setRows([...updatedRows]);
        return;
      }
    }
  };

  const handleSendShipments = async () => {
    if (isSending || rows.length === 0) return;
    setIsSending(true);

    const updatedRows = [...rows];
    const work: Array<{ providerCode: string; index: number }> = [];

    for (let i = 0; i < updatedRows.length; i++) {
      const row = updatedRows[i];
      if (row.status === 'completed' || row.assignmentState === 'CONFIRMED') continue;
      if (row.assignmentState === 'BLOCKED' || row.assignmentState === 'UNASSIGNED') {
        row.status = 'skipped';
        continue;
      }
      const unchanged =
        row.status === 'success' &&
        row.selectedProviderCode === row.sentProviderCode &&
        row.selectedServiceId === row.sentServiceId;
      if (unchanged) continue;
      work.push({
        providerCode: row.selectedProviderCode === 'manual' ? 'MANUAL' : row.selectedProviderCode,
        index: i,
      });
    }

    const incompleteBabelRows = work
      .map((w) => updatedRows[w.index])
      .filter(
        (r) =>
          isBabelProvider(r.selectedProviderCode) &&
          !isPackingComplete(r.cartons || [], r.catalog || []),
      );
    if (incompleteBabelRows.length > 0) {
      toast.error(
        isArabic
          ? `يوجد ${incompleteBabelRows.length} طلب مسند لشركة بابل لم يتم توزيع طرودها بالكامل. يرجى تعديل الطرود وتوزيع كافة المنتجات أولاً.`
          : `${incompleteBabelRows.length} Babel order(s) have incomplete package distribution. Please allocate all items across packages before sending.`,
      );
      setIsSending(false);
      return;
    }

    setRows([...updatedRows]);
    await runProviderAwarePool(work, async (item) => {
      await sendOneRow(updatedRows, item.index);
    });

    setIsSending(false);
    void qc.invalidateQueries({ queryKey: QK.omsOrders });
    void qc.invalidateQueries({ queryKey: QK.outboundOrders });
    void qc.invalidateQueries({ queryKey: QK.omsBatches });

    const finalSuccess = updatedRows.filter((r) => r.status === 'success').length;
    const finalFailed = updatedRows.filter((r) => r.status === 'failed').length;
    const skipped = updatedRows.filter((r) => r.status === 'skipped').length;

    toast.success(
      isArabic
        ? `اكتمل الإرسال: ${finalSuccess} ناجح، ${finalFailed} فشل، ${skipped} متجاوز`
        : `Dispatch finished: ${finalSuccess} ok, ${finalFailed} failed, ${skipped} skipped.`,
    );
  };

  const handleConfirmShippingComplete = async () => {
    const successful = rows.filter(
      (r) =>
        r.status === 'success' &&
        r.assignmentState !== 'BLOCKED' &&
        r.assignmentState !== 'UNASSIGNED',
    );
    if (successful.length === 0 || isCompleting) return;

    setIsCompleting(true);
    let completedCount = 0;
    const updatedRows = [...rows];

    for (let i = 0; i < updatedRows.length; i++) {
      const row = updatedRows[i];
      if (row.status !== 'success') continue;
      if (row.assignmentState === 'BLOCKED' || row.assignmentState === 'UNASSIGNED') continue;

      try {
        await OutboundApi.completeShippingDetails(row.outboundOrderId);
        row.status = 'completed';
        row.assignmentState = 'CONFIRMED';
        completedCount++;
      } catch (err: unknown) {
        row.status = 'failed';
        row.errorMessage =
          err instanceof Error
            ? err.message
            : isArabic
              ? 'فشل إكمال الشحن'
              : 'Failed to complete shipping';
      }
      setRows([...updatedRows]);
    }

    setIsCompleting(false);
    void qc.invalidateQueries({ queryKey: QK.omsOrders });
    void qc.invalidateQueries({ queryKey: QK.outboundOrders });
    void qc.invalidateQueries({ queryKey: QK.omsBatches });

    // The pages close this window in onSuccess; the confirmed orders' waybills open in their own
    // dialog, whose title says what was confirmed.
    const confirmedIds = updatedRows.filter((r) => r.status === 'completed').map((r) => r.orderId);
    const failedIds = new Set(successful.map((r) => r.orderId));
    const failures = updatedRows
      .filter((r) => failedIds.has(r.orderId) && r.status === 'failed')
      .map((r) => ({ orderNumber: r.orderNumber, message: r.errorMessage || (isArabic ? 'فشل' : 'Failed') }));
    if (confirmedIds.length > 0) {
      // The dialog lists the failed ones too, so none is lost when this window closes.
      setShippedOrderIds(confirmedIds);
      setConfirmFailures(failures);
    } else if (failures.length > 0) {
      const first = updatedRows.find((r) => r.status === 'failed' && r.errorMessage);
      const failedNow = failures.length;
      toast.error(
        (isArabic
          ? `تعذر تأكيد اكتمال الشحن لـ ${failedNow} طلب`
          : `Shipping could not be confirmed for ${failedNow} order(s)`) +
          (first ? ` — ${first.orderNumber}: ${serverMessageIn(first.errorMessage ?? '', isArabic)}` : ''),
      );
    }
    sentWaybills.clearNote();

    onSuccess();
    if (completedCount === successful.length) closeWindow();
  };

  const filterOptions: Array<{ value: DeliveryFilter; labelAr: string; labelEn: string }> = [
    { value: 'mixed', labelAr: 'الكل (Mixed)', labelEn: 'All / Mixed' },
    { value: 'address', labelAr: 'توصيل منزلي', labelEn: 'Home Delivery' },
    { value: 'hub', labelAr: 'توصيل للفرع', labelEn: 'Hub Delivery' },
  ];

  return (
    <>
    <ShippedWaybillsDialog
      orderIds={shippedOrderIds}
      failures={confirmFailures}
      isArabic={isArabic}
      onClose={() => {
        setShippedOrderIds([]);
        setConfirmFailures([]);
      }}
    />
    <Modal
      open={open}
      onClose={closeWindow}
      title={isArabic ? `شحن الطلبات المحددة (${rows.length})` : `Bulk Shipping (${rows.length})`}
      widthClass="max-w-7xl"
      dismissOnEscape={!editOrderId}
    >
      <div className="flex flex-col gap-4 p-6" dir={isArabic ? 'rtl' : 'ltr'}>
        {/* Owner 2026-12-11: the important filters stay in view; the rest are behind "More filters". */}
        <div className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-surface-sunken p-3" data-testid="bulk-ship-filters">
          <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-text-strong">
                {isArabic ? 'الناقل' : 'Carrier'}
              </span>
              <select
                className="rounded-lg border border-border-subtle bg-surface-card px-2 py-1.5 text-xs font-semibold"
                value={companyFilter}
                disabled={isSending || isCompleting}
                onChange={(e) => handleCompanyFilterChange(e.target.value)}
              >
                {companyOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
              <span className="text-xs font-semibold text-text-strong ms-2">
                {isArabic ? 'دافع الشحن' : 'Shipping Payer'}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { value: 'EMDAD_PAYS', labelAr: 'إمداد تتحمل تكلفة الشحن (افتراضي)', labelEn: 'Emdad Pays (Default)' },
                    { value: 'RECIPIENT_PAYS', labelAr: 'المستلم يتحمل تكلفة الشحن', labelEn: 'Recipient Pays' },
                    { value: 'keep', labelAr: 'حسب الطلب المحفوظ', labelEn: 'Per Saved Order' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={isSending || isCompleting}
                    onClick={() => handlePayerFilterChange(opt.value)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      payerFilter === opt.value
                        ? 'border-emerald-500 bg-status-success-bg text-status-success-fg'
                        : 'border-border-subtle bg-surface-card text-text-muted hover:bg-surface-hover'
                    }`}
                  >
                    {isArabic ? opt.labelAr : opt.labelEn}
                  </button>
                ))}
              </div>
            <button
              type="button"
              data-testid="bulk-ship-more-filters"
              aria-expanded={showMoreFilters}
              onClick={() => setShowMoreFilters((v) => !v)}
              className="ms-auto inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-card px-3 py-1.5 text-xs font-semibold text-text-body hover:bg-surface-hover"
            >
              <i className={`fa-solid ${showMoreFilters ? 'fa-chevron-up' : 'fa-sliders'} text-[10px]`} />
              {showMoreFilters
                ? isArabic ? 'إخفاء الفلاتر الإضافية' : 'Hide more filters'
                : isArabic ? 'فلاتر إضافية' : 'More filters'}
              {(() => {
                const n = activeHiddenFilterCount({ delivery: deliveryFilter, currency: currencyFilter, collection: collectionFilter });
                return n > 0 ? (
                  <span className="rounded-full bg-primary px-1.5 text-[10px] text-white">{n}</span>
                ) : null;
              })()}
            </button>
            <Button
              variant="secondary"
              size="sm"
              data-testid="bulk-ship-fetch-rates"
              disabled={isSending || isCompleting || rowsNeedingRates(rows).length === 0}
              onClick={() => fetchRatesFor(rows)}
              className="gap-1.5"
            >
              <i className="fa-solid fa-rotate text-[10px]" />
              <span>
                {isArabic
                  ? `جلب أسعار الناقلين (${rowsNeedingRates(rows).length})`
                  : `Fetch carrier rates (${rowsNeedingRates(rows).length})`}
              </span>
            </Button>
          </div>
          {showMoreFilters ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-2" data-testid="bulk-ship-hidden-filters">
                  <span className="text-xs font-semibold text-text-strong">
                    {isArabic ? 'نوع التوصيل' : 'Delivery Type'}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {filterOptions.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={isSending || isCompleting}
                        onClick={() => handleDeliveryFilterChange(opt.value)}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                          deliveryFilter === opt.value
                            ? 'border-emerald-500 bg-status-success-bg text-status-success-fg'
                            : 'border-border-subtle bg-surface-card text-text-muted hover:bg-surface-hover'
                        }`}
                      >
                        {isArabic ? opt.labelAr : opt.labelEn}
                      </button>
                    ))}
                  </div>
                  <span className="text-xs font-semibold text-text-strong ms-2">
                    {isArabic ? 'عملة السعر' : 'Rate currency'}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { value: 'all', labelAr: 'الكل', labelEn: 'All' },
                        { value: 'USD', labelAr: 'USD', labelEn: 'USD' },
                        { value: 'SYP', labelAr: 'ل.س', labelEn: 'SYP' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={isSending || isCompleting}
                        onClick={() => handleCurrencyFilterChange(opt.value)}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                          currencyFilter === opt.value
                            ? 'border-emerald-500 bg-status-success-bg text-status-success-fg'
                            : 'border-border-subtle bg-surface-card text-text-muted hover:bg-surface-hover'
                        }`}
                      >
                        {isArabic ? opt.labelAr : opt.labelEn}
                      </button>
                    ))}
                  </div>
                  <span className="text-xs font-semibold text-text-strong ms-2">
                    {isArabic ? 'عملة التحصيل' : 'COD / Collection currency'}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { value: 'all', labelAr: 'الكل', labelEn: 'All' },
                        { value: 'USD', labelAr: 'USD', labelEn: 'USD' },
                        { value: 'SYP', labelAr: 'ل.س', labelEn: 'SYP' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={`cod-${opt.value}`}
                        type="button"
                        disabled={isSending || isCompleting}
                        onClick={() => handleCollectionFilterChange(opt.value)}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                          collectionFilter === opt.value
                            ? 'border-emerald-500 bg-status-success-bg text-status-success-fg'
                            : 'border-border-subtle bg-surface-card text-text-muted hover:bg-surface-hover'
                        }`}
                      >
                        {isArabic ? opt.labelAr : opt.labelEn}
                      </button>
                    ))}
                  </div>
                  <span className="text-[11px] text-text-muted">
                    {isArabic
                      ? 'التوصية بعد الفلتر · بدون تأكيد تلقائي · Manual يدوي فقط'
                      : 'Recommend after filter · no auto-confirm · Manual is manual-only'}
                  </span>
            </div>
          ) : null}
        </div>

        {rows.some((r) => cannotCompare(r.quotes)) ? (
          <p className="text-xs text-status-warning-fg" data-testid="quotes-not-compared">
            {isArabic ? CANNOT_COMPARE.ar : CANNOT_COMPARE.en}
          </p>
        ) : null}
        {ratesProgress && ratesProgress.total > 0 && showRatesProgressBar(companyFilter) && (
          <div className="rounded-xl border border-sky-200 bg-sky-50/80 dark:border-sky-900 dark:bg-sky-950/30 px-4 py-3">
            {(() => {
              const pct = Math.min(
                100,
                Math.round((ratesProgress.done / ratesProgress.total) * 100),
              );
              const elapsedMs = Math.max(0, ratesClockMs - ratesProgress.startedAt);
              const remainingOrders = Math.max(0, ratesProgress.total - ratesProgress.done);
              const avgMs =
                ratesProgress.done > 0 ? elapsedMs / ratesProgress.done : 0;
              const etaMs =
                ratesProgress.done > 0 ? Math.round(avgMs * remainingOrders) : null;
              const formatEta = (ms: number) => {
                const sec = Math.max(1, Math.ceil(ms / 1000));
                if (sec < 60) return isArabic ? `${sec} ث` : `${sec}s`;
                const m = Math.floor(sec / 60);
                const s = sec % 60;
                return isArabic ? `${m} د ${s} ث` : `${m}m ${s}s`;
              };
              const activeNames = Object.values(ratesProgress.providerInFlight)
                .filter((p) => p.count > 0)
                .map((p) => p.name);
              return (
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-status-info-fg">
                      {isArabic
                        ? `جاري جلب الأسعار… ${pct}% (${ratesProgress.done}/${ratesProgress.total})`
                        : `Fetching rates… ${pct}% (${ratesProgress.done}/${ratesProgress.total})`}
                    </span>
                    <span className="text-status-info-fg tabular-nums">
                      {etaMs == null
                        ? isArabic
                          ? 'جاري تقدير الوقت…'
                          : 'Estimating time…'
                        : isArabic
                          ? `المتبقي ≈ ${formatEta(etaMs)}`
                          : `Remaining ≈ ${formatEta(etaMs)}`}
                      <span className="mx-1.5 opacity-40">·</span>
                      {isArabic
                        ? `مرّ ${formatEta(elapsedMs)}`
                        : `Elapsed ${formatEta(elapsedMs)}`}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-sky-100 dark:bg-sky-950">
                    <div
                      className="h-full rounded-full bg-sky-500 transition-[width] duration-300 ease-out"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="text-[11px] text-status-info-fg">
                    {activeNames.length > 0
                      ? isArabic
                        ? `الآن: ${activeNames.join(' · ')}`
                        : `Loading: ${activeNames.join(' · ')}`
                      : isArabic
                        ? 'بانتظار استجابة الناقلين…'
                        : 'Waiting on carrier responses…'}
                  </div>
                </div>
              );
            })()}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 bg-surface-sunken p-3 rounded-xl border border-border-subtle/70">
          <div className="flex items-center gap-3 flex-wrap text-xs text-text-muted">
            <span>
              {isArabic
                ? `مرسل: ${successCount} · فاشل: ${failedRows.length} · محظور: ${blockedCount} · بدون تعيين: ${unassignedCount}`
                : `Sent: ${successCount} · Failed: ${failedRows.length} · Blocked: ${blockedCount} · Unassigned: ${unassignedCount}`}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-status-success-bg border border-status-success-border px-2.5 py-0.5 text-[11px] font-medium text-status-success-fg">
              <i className="fa-solid fa-sparkles text-emerald-500" />
              <span>
                {isArabic ? 'أرخص تكلفة فعلية (FX) — بانتظار تأكيدك' : 'Cheapest FX cost — awaiting your confirm'}
              </span>
            </span>
          </div>
          <Button
            variant="primary"
            size="sm"
            loading={isSending}
            disabled={isSending || isCompleting || rows.length === 0}
            onClick={() => void handleSendShipments()}
            className="gap-2 bg-primary hover:bg-primary-hover text-white font-semibold shadow-xs"
          >
            <i className="fa-solid fa-paper-plane text-xs" />
            <span>{isArabic ? 'إرسال الشحنات' : 'Send Shipment'}</span>
          </Button>
        </div>

        <div className="max-h-[62vh] overflow-x-auto overflow-y-auto rounded-xl border border-border-subtle bg-surface-panel shadow-xs">
          <table className="w-full text-start text-xs border-collapse">
            <thead className="bg-surface-sunken border-b border-border-subtle sticky top-0 z-10 text-text-muted">
              <tr>
                <th className="p-3 text-start font-semibold whitespace-nowrap">{isArabic ? 'رقم الطلب' : 'Order #'}</th>
                <th className="p-3 text-start font-semibold whitespace-nowrap">{isArabic ? 'العميل' : 'Client'}</th>
                <th className="p-3 text-start font-semibold whitespace-nowrap">{isArabic ? 'المستلم' : 'Recipient'}</th>
                <th className="p-3 text-start font-semibold whitespace-nowrap">{isArabic ? 'الهاتف' : 'Phone'}</th>
                <th className="p-3 text-start font-semibold whitespace-nowrap">{isArabic ? 'المدينة' : 'City'}</th>
                <th className="p-3 text-start font-semibold whitespace-nowrap">{isArabic ? 'الإجمالي' : 'Total'}</th>
                <th className="p-3 text-start font-semibold whitespace-nowrap">{isArabic ? 'الطرود' : 'Packages'}</th>
                <th className="p-3 text-start font-semibold min-w-[340px]">
                  {isArabic ? 'الناقلون المتاحون' : 'Available Carriers'}
                </th>
                <th className="p-3 text-start font-semibold whitespace-nowrap">{isArabic ? 'الحالة' : 'Status'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {rows.map((row) => {
                const isSuccess = row.status === 'success' || row.status === 'completed';
                const isFailed = row.status === 'failed';
                const locked = isLockedAssignmentState(row.assignmentState);
                const isBlocked = row.assignmentState === 'BLOCKED';

                const rowBgClass = isBlocked
                  ? 'bg-amber-500/10 dark:bg-amber-950/20'
                  : isSuccess
                    ? 'bg-emerald-500/10 dark:bg-emerald-950/20'
                    : isFailed
                      ? 'bg-rose-500/10 dark:bg-rose-950/20'
                      : 'hover:bg-surface-hover/50';

                return (
                  <tr key={row.orderId} className={`transition-colors ${rowBgClass}`}>
                    <td className="p-3 font-bold text-text-strong whitespace-nowrap align-top">
                      <div className="flex flex-col items-start gap-1">
                        <span>{row.orderNumber}</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            data-testid="bulk-ship-edit-order"
                            title={isArabic ? 'تعديل الطلب' : 'Edit order'}
                            disabled={isSending}
                            onClick={() => setEditOrderId(row.orderId)}
                            className="inline-flex items-center gap-1 rounded border border-border-subtle bg-surface-card px-2 py-0.5 text-[11px] font-medium text-brand-600 hover:bg-surface-sunken disabled:opacity-50"
                          >
                            <i className="fa-solid fa-pen text-[9px]" />
                            <span>{isArabic ? 'تعديل' : 'Edit'}</span>
                          </button>
                          <button
                            type="button"
                            data-testid="bulk-ship-remove-row"
                            title={isArabic ? 'إزالة من القائمة' : 'Remove from this list'}
                            aria-label={isArabic ? `إزالة ${row.orderNumber}` : `Remove ${row.orderNumber}`}
                            disabled={isSending || !canRemoveBulkRow(row)}
                            onClick={() => handleRemoveRow(row.orderId)}
                            className="inline-flex h-6 w-6 items-center justify-center rounded border border-border-subtle bg-surface-card text-[11px] text-status-danger-fg hover:bg-rose-500/10 disabled:opacity-40"
                          >
                            <i className="fa-solid fa-xmark" />
                          </button>
                        </div>
                      </div>
                    </td>
                    <td className="p-3 text-text-strong whitespace-nowrap align-top">{row.clientName}</td>
                    <td className="p-3 text-text-strong whitespace-nowrap align-top">{row.customerName}</td>
                    <td className="p-3 text-text-muted whitespace-nowrap align-top" dir="ltr">
                      {row.customerPhone}
                    </td>
                    <td className="p-3 text-text-muted whitespace-nowrap align-top">{row.city}</td>
                    <td className="p-3 text-text-strong font-medium whitespace-nowrap align-top">
                      {row.total}
                    </td>
                    <td className="p-3 whitespace-nowrap align-top">
                      {row.outboundOrderId ? (
                        <div className="flex flex-col gap-1 items-start">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-text-strong">
                            <i className="fa-solid fa-boxes-stacked text-status-info-fg" />
                            <span>
                              {isArabic
                                ? `${row.cartons?.length || 1} طرد`
                                : `${row.cartons?.length || 1} pkg`}
                            </span>
                          </div>
                          {isBabelProvider(row.selectedProviderCode) ? (
                            isPackingComplete(row.cartons || [], row.catalog || []) ? (
                              <span className="inline-flex items-center gap-1 rounded bg-status-success-bg px-1.5 py-0.5 text-[10px] font-semibold text-status-success-fg border border-status-success-border">
                                <i className="fa-solid fa-check text-[9px]" />
                                {isArabic ? 'موزع بالكامل' : 'Allocated'}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded bg-status-warning-bg px-1.5 py-0.5 text-[10px] font-semibold text-status-warning-fg border border-status-warning-border animate-pulse">
                                <i className="fa-solid fa-triangle-exclamation text-[9px]" />
                                {isArabic ? 'توزيع إلزامي' : 'Required'}
                              </span>
                            )
                          ) : null}
                          <button
                            type="button"
                            disabled={locked || isSending}
                            onClick={() => setEditingCartonsRow(row)}
                            className="inline-flex items-center gap-1 rounded border border-border-subtle bg-surface-card px-2 py-0.5 text-[11px] font-medium text-brand-600 hover:bg-surface-sunken disabled:opacity-50"
                          >
                            <i className="fa-solid fa-pen-to-square text-[9px]" />
                            <span>{isArabic ? 'تعديل الطرود' : 'Edit pkgs'}</span>
                          </button>
                        </div>
                      ) : (
                        <span className="text-text-muted">—</span>
                      )}
                    </td>
                    <td className="p-3 align-top">
                      {ratesNotFetched(row) && !locked ? (
                        // Owner 2026-12-11: no carrier call until someone asks for this row's rates.
                        <div className="flex flex-wrap items-center gap-2 py-2" data-testid="bulk-ship-rates-not-fetched">
                          <span className="text-xs text-text-muted">
                            {row.quotesError ||
                              (isArabic ? 'لم يتم جلب الأسعار بعد' : 'Rates not fetched yet')}
                          </span>
                          <button
                            type="button"
                            data-testid="bulk-ship-fetch-row-rates"
                            disabled={isSending || !row.outboundOrderId}
                            onClick={() => fetchRatesFor([row])}
                            className="rounded-full border border-sky-400 bg-sky-50/60 px-3 py-1 text-xs font-semibold text-sky-800 hover:bg-sky-100 disabled:opacity-50 dark:bg-sky-950/40 dark:text-sky-200"
                          >
                            {isArabic ? 'جلب الأسعار' : 'Fetch rates'}
                          </button>
                          {/* Client 2026-12-16: under one carrier, manual only where it has nothing for the order. */}
                          {manualShippingOffered(companyFilter, null) && (
                          <button
                            type="button"
                            data-testid="bulk-ship-manual-no-rates"
                            disabled={isSending || locked}
                            onClick={() => handleSelectManual(row.orderId)}
                            className="rounded-full border border-emerald-400 bg-emerald-50/60 px-3 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 dark:bg-emerald-950/40 dark:text-emerald-200"
                          >
                            {isArabic ? 'شحن يدوي' : 'Ship manually'}
                          </button>
                          )}
                        </div>
                      ) : isRowWaitingForQuotes(row) ? (
                        // Owner 2026-12-09: Manual shipping needs no carrier prices, so it can be
                        // chosen at once instead of waiting for the rates of every carrier.
                        <div className="flex flex-wrap items-center gap-3 py-2">
                          <span className="flex items-center gap-2 text-status-info-fg">
                            <i className="fa-solid fa-spinner fa-spin text-sm" />
                            <span className="text-xs font-medium">
                              {row.ratesRequested
                                ? isArabic ? 'جاري جلب الأسعار…' : 'Fetching rates…'
                                : isArabic ? 'جاري تحميل الطلب…' : 'Loading order…'}
                            </span>
                          </span>
                          {manualShippingOffered(companyFilter, null) && (
                          <button
                            type="button"
                            data-testid="bulk-ship-manual-while-loading"
                            disabled={isSending || locked}
                            onClick={() => handleSelectManual(row.orderId)}
                            className="rounded-full border border-emerald-400 bg-emerald-50/60 px-3 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 dark:bg-emerald-950/40 dark:text-emerald-200"
                          >
                            {isArabic ? 'شحن يدوي بدون انتظار' : 'Ship manually (no waiting)'}
                          </button>
                          )}
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-2 items-start">
                          <label className="flex w-full items-center gap-2 text-[11px] text-text-muted">
                            <span className="font-semibold">{isArabic ? 'دافع الشحن' : 'Payer'}</span>
                            <select
                              className="rounded-md border border-border-subtle bg-surface-card px-2 py-1 text-xs font-semibold text-text-strong"
                              value={row.paymentMode}
                              disabled={locked || isSending || isCompleting}
                              onChange={(e) => {
                                const mode = e.target.value as ShippingPaymentMode;
                                setRows((prev) =>
                                  prev.map((r) =>
                                    r.orderId === row.orderId
                                      ? {
                                          ...r,
                                          paymentMode: mode,
                                          selectedPayer: mapPayerForCarrier(mode, r.selectedProviderCode),
                                        }
                                      : r,
                                  ),
                                );
                              }}
                            >
                              <option value="EMDAD_PAYS">{isArabic ? 'إمداد تتحمل تكلفة الشحن' : 'Emdad Pays'}</option>
                              <option value="RECIPIENT_PAYS">{isArabic ? 'المستلم يتحمل تكلفة الشحن' : 'Recipient Pays'}</option>
                            </select>
                          </label>
                          {row.quotes.length === 0 && (
                            <div className="w-full text-[11px] text-amber-800 flex items-center gap-1.5 bg-amber-500/10 px-2 py-1 rounded-lg border border-amber-500/20 mb-0.5">
                              <i className="fa-solid fa-triangle-exclamation text-[10px]" />
                              <span>
                                {row.quotesError ||
                                  (isArabic
                                    ? 'لا يوجد ناقلون لهذا الفلتر — يمكنك المتابعة بشحن يدوي'
                                    : 'No carriers for this filter — continue with Manual shipping')}
                              </span>
                            </div>
                          )}
                          {row.quotes.map((q) => {
                            const isSelected =
                              row.selectedServiceId === q.serviceId ||
                              (!row.selectedServiceId &&
                                row.selectedProviderCode === q.carrierId);
                            const dual =
                              (q.prices?.filter((p) =>
                                ['USD', 'SYP'].includes(currencyFamily(p.currency)),
                              ).length ?? 0) >= 2;
                            return (
                              <div
                                key={q.serviceId}
                                className={`group relative flex flex-col justify-between rounded-xl border p-2 text-start min-w-[140px] max-w-[180px] ${
                                  isSelected
                                    ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40 ring-1 ring-emerald-500/50'
                                    : 'border-border-subtle bg-surface-card'
                                } ${locked || isSending ? 'opacity-80' : ''}`}
                              >
                                <button
                                  type="button"
                                  disabled={isSending || locked || q.available === false}
                                  onClick={() => handleSelectQuote(row.orderId, q)}
                                  className="text-start disabled:cursor-not-allowed"
                                >
                                  <div className="flex items-center justify-between gap-1 w-full">
                                    <span
                                      className="text-xs font-bold text-text-strong truncate"
                                      title={q.serviceName}
                                    >
                                      {q.serviceName}
                                    </span>
                                    {q.isRecommended && companyFilter === 'auto' && (
                                      <span className="shrink-0 rounded bg-emerald-600 px-1 text-[9px] font-extrabold text-white uppercase">
                                        {isArabic ? 'الأوفر' : 'Best'}
                                      </span>
                                    )}
                                  </div>
                                  <div className="mt-1.5 flex items-baseline justify-between gap-1">
                                    <span className="text-xs font-extrabold text-status-info-fg tabular-nums">
                                      <bdi>{quotePriceText(q, isArabic, (price, currency) => moneyText(price, currency, isArabic ? 'ar' : 'en'))}</bdi>
                                    </span>
                                    <span className="text-[10px] text-text-muted">
                                      {q.deliveryType === 'hub'
                                        ? isArabic
                                          ? 'فرع'
                                          : 'Hub'
                                        : isArabic
                                          ? 'منزلي'
                                          : 'Home'}
                                    </span>
                                  </div>
                                  {q.available === false && q.unavailableReason && (
                                    <span className="mt-1 block text-[10px] text-status-warning-fg">
                                      {bilingualPart(q.unavailableReason, isArabic)}
                                    </span>
                                  )}
                                </button>
                                {q.deliveryType === 'hub' && q.hubs && q.hubs.length > 0 ? (
                                  <label className="mt-1.5 block text-[10px] text-text-muted">
                                    <span className="font-semibold">فرع التسليم</span>
                                    <select
                                      className="mt-0.5 w-full rounded border border-border-subtle bg-surface-card px-1 py-0.5 text-[10px] text-text-strong"
                                      value={isSelected ? row.selectedHubId || '' : q.nearestHubId || ''}
                                      disabled={locked || isSending || isCompleting}
                                      onClick={(e) => e.stopPropagation()}
                                      onChange={(e) => {
                                        const hubId = e.target.value;
                                        if (!hubId) return;
                                        void handleSelectHub(row.orderId, q, hubId);
                                      }}
                                    >
                                      <option value="">
                                        {q.nearestHubDetermined
                                          ? isArabic
                                            ? 'اختر الفرع'
                                            : 'Select hub'
                                          : 'تعذر تحديد الأقرب — اختر الفرع'}
                                      </option>
                                      {q.hubs.map((hub) => (
                                        <option key={hub.id} value={hub.id}>
                                          {hub.name}
                                          {hub.nearest ? ' — الأقرب إلى المشتري' : ''}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                ) : null}
                                {dual && !locked && (
                                  <div className="mt-1.5 flex gap-1">
                                    {(['USD', 'SYP'] as const).map((cur) => {
                                      const p = q.prices?.find((x) => x.currency.toUpperCase() === cur);
                                      if (!p) return null;
                                      const active = (q.currency || '').toUpperCase() === cur;
                                      return (
                                        <button
                                          key={cur}
                                          type="button"
                                          disabled={isSending}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleToggleQuoteCurrency(row.orderId, q, cur);
                                          }}
                                          className={`rounded px-1.5 py-0.5 text-[9px] font-bold border ${
                                            active
                                              ? 'border-sky-500 bg-status-info-bg text-status-info-fg'
                                              : 'border-border-subtle text-text-muted'
                                          }`}
                                        >
                                          {cur}
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                          {manualShippingOffered(companyFilter, row.quotes.length) && (
                          <button
                            type="button"
                            data-testid="bulk-ship-manual-option"
                            disabled={isSending || locked}
                            onClick={() => handleSelectManual(row.orderId)}
                            className={`flex min-w-[130px] flex-col justify-between rounded-xl border p-2 text-start ${
                              row.explicitManual && row.selectedProviderCode === 'manual'
                                ? 'border-emerald-500 bg-emerald-50/70 ring-1 ring-emerald-500/50'
                                : row.quotes.length === 0
                                  ? 'border-emerald-400 bg-emerald-50/50 ring-1 ring-emerald-400/40'
                                  : 'border-border-subtle bg-surface-card'
                            }`}
                          >
                            <span className="text-xs font-bold">
                              {isArabic ? 'شحن يدوي' : 'Manual shipping'}
                            </span>
                            <span className="mt-1 text-[10px] text-text-muted">
                              {row.quotes.length === 0
                                ? isArabic
                                  ? 'متابعة الـworkflow يدويًا'
                                  : 'Continue workflow manually'
                                : isArabic
                                  ? 'اختيار يدوي فقط'
                                  : 'Manual pick only'}
                            </span>
                          </button>
                          )}
                          {isBabelProvider(row.selectedProviderCode) &&
                            !isPackingComplete(row.cartons || [], row.catalog || []) && (
                              <div className="w-full mt-2 flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-status-warning-border bg-status-warning-bg px-2.5 py-1.5 text-xs text-status-warning-fg">
                                <div className="flex items-center gap-1.5">
                                  <i className="fa-solid fa-triangle-exclamation text-status-warning-fg" />
                                  <span>
                                    {isArabic
                                      ? 'بابل تتطلب تحديد عدد الطرود وتوزيع المنتجات عليها'
                                      : 'Babel requires all items allocated to packages'}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setEditingCartonsRow(row)}
                                  className="underline font-bold text-amber-800 dark:text-amber-300 hover:text-amber-950"
                                >
                                  {isArabic ? 'توزيع الآن' : 'Allocate now'}
                                </button>
                              </div>
                            )}
                        </div>
                      )}
                    </td>
                    <td className="p-3 whitespace-nowrap align-top">
                      {row.assignmentState === 'BLOCKED' && (
                        <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold bg-status-warning-bg text-status-warning-fg border border-status-warning-border">
                          <i className="fa-solid fa-ban text-[11px]" />
                          {isArabic ? 'محظور / معلّق' : 'Blocked'}
                        </span>
                      )}
                      {row.assignmentState === 'UNASSIGNED' && row.status === 'pending' && (
                        <span className="inline-flex items-center gap-1 text-status-warning-fg">
                          <i className="fa-solid fa-circle-exclamation text-[10px]" />
                          {isArabic ? 'يحتاج تعيين' : 'Needs attention'}
                        </span>
                      )}
                      {row.assignmentState === 'RECOMMENDED' && row.status === 'pending' && (
                        <span className="inline-flex items-center gap-1 text-text-muted">
                          <i className="fa-regular fa-clock text-[10px]" />
                          {isArabic ? 'موصى · بانتظار الإرسال' : 'Recommended'}
                        </span>
                      )}
                      {row.assignmentState === 'USER_MODIFIED' && row.status === 'pending' && (
                        <span className="inline-flex items-center gap-1 text-text-muted">
                          <i className="fa-regular fa-clock text-[10px]" />
                          {isArabic ? 'معدّل · بانتظار الإرسال' : 'Modified · pending'}
                        </span>
                      )}
                      {row.status === 'sending' && (
                        <span className="inline-flex items-center gap-1 text-primary">
                          <i className="fa-solid fa-spinner fa-spin text-[10px]" />
                          {isArabic ? 'جاري الإرسال…' : 'Sending…'}
                        </span>
                      )}
                      {row.status === 'skipped' && (
                        <span className="text-xs text-text-muted">
                          {isArabic ? 'متجاوز' : 'Skipped'}
                        </span>
                      )}
                      {isSuccess && (
                        <div className="flex flex-col gap-1">
                          <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold bg-status-success-bg text-status-success-fg border border-status-success-border">
                            <i className="fa-solid fa-circle-check text-[11px] text-status-success-fg" />
                            {row.assignmentState === 'CONFIRMED' || row.status === 'completed'
                              ? isArabic
                                ? 'مؤكد'
                                : 'Confirmed'
                              : row.awb
                                ? `${isArabic ? 'مُرسل ·' : 'Sent ·'} ${row.awb}`
                                : isArabic
                                  ? 'مُرسل (يدوي)'
                                  : 'Sent (manual)'}
                          </span>
                          {locked && (
                            <button
                              type="button"
                              className="text-[10px] text-status-info-fg underline"
                              onClick={() => handleReopenAssignment(row.orderId)}
                            >
                              {isArabic ? 'إعادة فتح التعديل' : 'Reopen to edit'}
                            </button>
                          )}
                        </div>
                      )}
                      {isFailed && (
                        <div className="flex flex-col">
                          <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold bg-status-error-bg text-status-error-fg border border-status-error-border">
                            <i className="fa-solid fa-circle-xmark text-[11px]" />
                            {isArabic ? 'فشل' : 'Failed'}
                          </span>
                          {row.shippingError ? (
                            <ShipmentErrorActions
                              outboundOrderId={row.outboundOrderId}
                              companyId={row.companyId}
                              error={row.shippingError}
                              carrierCode={row.selectedProviderCode}
                              isArabic={isArabic}
                              busy={isSending}
                              onRetry={(opts) => {
                                const updated = [...rows];
                                const index = updated.findIndex((r) => r.orderId === row.orderId);
                                if (index < 0) return;
                                updated[index] = { ...updated[index], status: 'sending', errorMessage: null };
                                setRows(updated);
                                void sendOneRow(updated, index, opts);
                              }}
                            />
                          ) : row.errorMessage ? (
                            <span className="text-[10px] text-status-error-fg mt-0.5 max-w-[200px] truncate" title={row.errorMessage}>
                              {row.errorMessage}
                            </span>
                          ) : null}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <WaybillNote note={sentWaybills.note} />
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-border-subtle">
          <Button variant="secondary" size="sm" onClick={closeWindow} disabled={isSending || isCompleting}>
            {isArabic ? 'إغلاق' : 'Close'}
          </Button>
          <div className="flex flex-wrap items-center gap-2">
          {/* Client 2026-12-16: the waybills of the orders sent in this window, before or after Confirm. */}
          <Button
            variant="secondary"
            size="sm"
            data-testid="bulk-ship-download-waybills"
            loading={sentWaybills.busy === 'download'}
            disabled={successCount === 0 || isSending || isCompleting || sentWaybills.busy !== null}
            onClick={() => void sentWaybills.run(sentOrderIds(rows), 'download')}
            className="gap-2"
          >
            <i className="fa-solid fa-download text-xs" aria-hidden />
            <span>{isArabic ? `تحميل البوالص (${successCount})` : `Download waybills (${successCount})`}</span>
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={isCompleting}
            disabled={successCount === 0 || isSending || isCompleting}
            onClick={() => void handleConfirmShippingComplete()}
            className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
          >
            <i className="fa-solid fa-check-double text-xs" />
            <span>
              {isArabic
                ? `تأكيد اكتمال الشحن (${successCount})`
                : `Confirm Shipping as Complete (${successCount})`}
            </span>
          </Button>
          </div>
        </div>
      </div>

      {editingCartonsRow && (
        <OmsBulkCartonModal
          open={Boolean(editingCartonsRow)}
          orderNumber={editingCartonsRow.orderNumber}
          clientName={editingCartonsRow.clientName}
          customerName={editingCartonsRow.customerName}
          providerCode={editingCartonsRow.selectedProviderCode}
          carrierName={editingCartonsRow.selectedCarrierName}
          cartons={editingCartonsRow.cartons}
          catalog={editingCartonsRow.catalog}
          onClose={() => setEditingCartonsRow(null)}
          onSave={handleSaveCartons}
          isArabic={isArabic}
        />
      )}
      <OmsOrderEditWindow orderId={editOrderId} onClose={() => setEditOrderId(null)} onSaved={handleOrderEdited} />
    </Modal>
    </>
  );
}

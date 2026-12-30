/**
 * Dashboard shipping fee calculator. Read only: it asks for a carrier quote (POST /shipping/rates) and our
 * configured fee (POST /shipping/fee-rates/preview). It never creates or changes a shipment.
 */
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Alert, Button, Field, Input, Select } from '@ds5';

import { ShippingApi, type QuoteShippingRatesInput } from '../../api/shipping';
import { QK } from '../../constants/query-keys';
import { listCities, listDistricts, listNeighborhoods } from '../../data/syria-address';
import { formatMoney } from '../../lib/money';
import { compareFees, evenParts, volumeFromDimensions } from '../../lib/shipping-calculator';
import { ltrText } from '../../../../shared/lib/money-text';
import { isArabicUi, serverText, tr } from '../../lib/ui-text';

const EMPTY = {
  carrier: '',
  courier: '',
  governorate: '',
  city: '',
  town: '',
  weight: '',
  pieces: '1',
  length: '',
  width: '',
  height: '',
  volume: '',
  cod: '',
  packageType: 'box' as 'box' | 'envelope',
  deliveryType: 'address' as 'address' | 'hub',
};

type Submitted = { quote: QuoteShippingRatesInput; connected: boolean; courier: string };

function serverMessage(error: unknown): string {
  const message = (error as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  if (typeof message === 'string') return serverText(message);
  return error instanceof Error ? error.message : tr('Request failed.', 'فشل الطلب.');
}

export function ShippingFeeCalculator({ companyId, canSeeOurFee }: { companyId: string; canSeeOurFee: boolean }) {
  const [form, setForm] = useState(EMPTY);
  const [sent, setSent] = useState<Submitted | null>(null);
  // A changed input makes the shown result stale, so it is removed.
  const set = (patch: Partial<typeof EMPTY>) => {
    setForm((f) => ({ ...f, ...patch }));
    setSent(null);
  };

  const providers = useQuery({ queryKey: QK.shipping.providers, queryFn: () => ShippingApi.listProviders(), staleTime: 60_000 });
  const filterOptions = useQuery({
    queryKey: ['shipping', 'carrier-filter-options'],
    queryFn: () => ShippingApi.carrierFilterOptions(),
    staleTime: 10 * 60_000,
  });
  const fx = useQuery({ queryKey: ['shipping', 'fx'], queryFn: () => ShippingApi.getFx(), staleTime: 60_000 });

  const carriers = (providers.data ?? []).filter((p) => p.enabled && p.code !== 'MANUAL' && p.code !== 'MOCK_CARRIER');
  const couriers = form.carrier === 'SILA_SY' ? (filterOptions.data ?? []).filter((o) => o.value.startsWith('sila:')) : [];

  const pieces = Math.max(1, Math.floor(Number(form.pieces)) || 1);
  const weight = Number(form.weight);
  const volume =
    volumeFromDimensions(Number(form.length), Number(form.width), Number(form.height), pieces) ??
    (Number(form.volume) > 0 ? Number(form.volume) : null);
  const ready = Boolean(form.carrier && form.governorate && form.city && weight > 0);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    const cod = Number(form.cod);
    const parts = evenParts(weight, pieces);
    setSent({
      connected: carriers.some((c) => c.code === form.carrier && c.connected),
      courier: form.courier,
      quote: {
        providerCode: form.carrier,
        packageType: form.packageType,
        deliveryType: form.deliveryType,
        weightKg: weight,
        governorate: form.governorate,
        city: form.city,
        ...(form.town ? { neighborhood: form.town } : {}),
        ...(volume != null ? { volumeCbm: volume } : {}),
        ...(parts ? { parts } : {}),
        ...(cod > 0 ? { codAmount: cod, currency: 'USD' } : {}),
      },
    });
  };

  const quote = useQuery({
    queryKey: ['dashboard', 'calculator', 'quote', sent?.quote],
    queryFn: () => ShippingApi.quoteRates(sent!.quote),
    enabled: !!sent?.connected,
    retry: false,
  });
  const ourFee = useQuery({
    queryKey: ['dashboard', 'calculator', 'fee', sent?.quote, companyId],
    queryFn: () =>
      ShippingApi.previewClientFee({
        scope: 'local',
        ...(companyId ? { companyId } : {}),
        governorate: sent!.quote.governorate!,
        cityRegion: sent!.quote.city!,
        ...(sent!.quote.neighborhood ? { townNeighborhood: sent!.quote.neighborhood } : {}),
        weightKg: sent!.quote.weightKg,
      }),
    enabled: !!sent && canSeeOurFee,
    retry: false,
  });

  const rate = fx.data?.usable ? fx.data.activeRate : null;
  const money = (amount: number | null, currency: string) => {
    if (amount == null) return '—';
    return isArabicUi() ? ltrText(formatMoney(amount, currency)) : formatMoney(amount, currency);
  };
  const quotes = (quote.data?.quotes ?? []).filter(
    (q) => !sent?.courier || q.serviceId.toLowerCase().startsWith(`sila_sy:${sent.courier}`),
  );
  const text = (label: string, key: 'weight' | 'pieces' | 'length' | 'width' | 'height' | 'volume' | 'cod', min = 0) => (
    <Field label={label} htmlFor={`calc-${key}`}>
      <Input id={`calc-${key}`} type="number" inputMode="decimal" min={min} step="any" dir="ltr" value={form[key]} onChange={(e) => set({ [key]: e.target.value })} />
    </Field>
  );
  const place = (label: string, key: 'governorate' | 'city' | 'town', options: string[], reset: Partial<typeof EMPTY>) => (
    <Field label={label} htmlFor={`calc-${key}`}>
      <Select id={`calc-${key}`} value={form[key]} disabled={!options.length} onChange={(e) => set({ ...reset, [key]: e.target.value })}>
        <option value="">—</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </Select>
    </Field>
  );

  return (
    <section className="ed-card" data-testid="dashboard-calculator">
      <div className="ed-card-head">
        <div>
          <h2 className="ed-card-title">{tr('Shipping fee calculator', 'حاسبة أجور الشحن')}</h2>
          <p className="ed-card-sub">
            {tr(
              'Compares the carrier quote with our fee. Nothing is saved and no shipment is created.',
              'تقارن سعر الناقل بأجرتنا. لا يُحفظ شيء ولا تُنشأ أي شحنة.',
            )}
          </p>
        </div>
      </div>
      <form className="ed-card-body ed-dash" onSubmit={submit}>
        <div className="ed-dash-form">
          <Field label={tr('Carrier', 'الناقل')} htmlFor="calc-carrier">
            <Select id="calc-carrier" value={form.carrier} onChange={(e) => set({ carrier: e.target.value, courier: '' })}>
              <option value="">—</option>
              {carriers.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.connected ? c.name : `${c.name} (${tr('not connected', 'غير متصلة')})`}
                </option>
              ))}
            </Select>
          </Field>
          {couriers.length ? (
            <Field label={tr('Sila courier', 'شركة صلة الفرعية')} htmlFor="calc-courier">
              <Select id="calc-courier" value={form.courier} onChange={(e) => set({ courier: e.target.value })}>
                <option value="">{tr('All couriers', 'كل الشركات')}</option>
                {couriers.map((o) => (
                  <option key={o.value} value={o.value.slice('sila:'.length)}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          {place(tr('Governorate', 'المحافظة'), 'governorate', listCities(), { city: '', town: '' })}
          {place(tr('City / region', 'المدينة / المنطقة'), 'city', listDistricts(form.governorate), { town: '' })}
          {place(tr('Town / neighborhood', 'البلدة / الحي'), 'town', listNeighborhoods(form.governorate, form.city), {})}
          {text(tr('Total weight (kg)', 'الوزن الكلي (كغ)'), 'weight')}
          {text(tr('Pieces', 'عدد القطع'), 'pieces', 1)}
          {text(tr('Length (cm)', 'الطول (سم)'), 'length')}
          {text(tr('Width (cm)', 'العرض (سم)'), 'width')}
          {text(tr('Height (cm)', 'الارتفاع (سم)'), 'height')}
          {text(tr('or volume (m³)', 'أو الحجم (م³)'), 'volume')}
          {text(tr('COD amount (USD)', 'مبلغ التحصيل (دولار)'), 'cod')}
          <Field label={tr('Package type', 'نوع الطرد')} htmlFor="calc-package">
            <Select id="calc-package" value={form.packageType} onChange={(e) => set({ packageType: e.target.value as 'box' | 'envelope' })}>
              <option value="box">{tr('Box', 'صندوق')}</option>
              <option value="envelope">{tr('Envelope', 'مغلف')}</option>
            </Select>
          </Field>
          <Field label={tr('Delivery type', 'نوع التسليم')} htmlFor="calc-delivery">
            <Select id="calc-delivery" value={form.deliveryType} onChange={(e) => set({ deliveryType: e.target.value as 'address' | 'hub' })}>
              <option value="address">{tr('Address (door delivery)', 'العنوان (تسليم للباب)')}</option>
              <option value="hub">{tr('Hub (customer collects)', 'المركز (يستلم العميل)')}</option>
            </Select>
          </Field>
        </div>
        <div className="ed-dash-actions">
          <Button type="submit" variant="primary" disabled={!ready || quote.isFetching || ourFee.isFetching} data-testid="calculator-submit">
            {tr('Calculate', 'احسب')}
          </Button>
          {!ready ? (
            <small>{tr('Choose a carrier, governorate and city, and enter the weight.', 'اختر الناقل والمحافظة والمدينة وأدخل الوزن.')}</small>
          ) : null}
        </div>

        {sent ? (
          <div className="ed-dash" aria-live="polite">
            <p data-testid="calculator-our-fee">
              {tr('Our fee for this destination', 'أجرتنا لهذه الوجهة')}:{' '}
              {!canSeeOurFee ? (
                tr('only a super admin can see it.', 'لا يراها إلا المدير العام.')
              ) : ourFee.data ? (
                <b className="ed-num">{money(ourFee.data.amount, ourFee.data.currency)}</b>
              ) : ourFee.isError ? (
                serverMessage(ourFee.error)
              ) : (
                tr('Loading…', 'جارٍ التحميل…')
              )}
              {ourFee.data?.isClientSpecific ? ` (${tr('client rate', 'سعر خاص بالعميل')})` : ''}
            </p>
            {!sent.connected ? (
              <Alert tone="warning" testId="calculator-not-configured">
                {tr('This carrier is not connected here, so it cannot give a quote.', 'هذا الناقل غير متصل هنا، لذلك لا يمكنه إعطاء سعر.')}
              </Alert>
            ) : quote.isFetching ? (
              <p role="status">{tr('Asking the carrier…', 'جارٍ طلب السعر من الناقل…')}</p>
            ) : quote.isError ? (
              <Alert tone="danger">{serverMessage(quote.error)}</Alert>
            ) : quote.data ? (
              <>
                {quote.data.errors.map((e) => (
                  <Alert key={`${e.carrierId}-${e.message}`} tone="danger">
                    {serverText(e.message)}
                  </Alert>
                ))}
                {!quotes.length && !quote.data.errors.length ? (
                  <Alert tone="warning" testId="calculator-no-quote">
                    {tr('The carrier gave no price for this destination and shipment.', 'لم يقدم الناقل سعراً لهذه الوجهة والشحنة.')}
                  </Alert>
                ) : null}
                {quotes.length ? (
                  <div className="ed-table-scroll">
                    <table className="ed-table" data-testid="calculator-result">
                      <thead>
                        <tr>
                          <th>{tr('Service', 'الخدمة')}</th>
                          <th className="ed-right">{tr('Carrier fee', 'أجرة الناقل')}</th>
                          <th className="ed-right">{tr('Our fee', 'أجرتنا')}</th>
                          <th className="ed-right">{tr('Difference (margin)', 'الفرق (الهامش)')}</th>
                          <th className="ed-right">{tr('Margin in USD', 'الهامش بالدولار')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {quotes.flatMap((q) =>
                          (q.prices?.length ? q.prices : [{ price: q.price, currency: q.currency }]).map((p) => {
                            // 0 means the carrier returned no real price, not free shipping.
                            const priced = p.price > 0;
                            const c = compareFees({ price: p.price, currency: p.currency, sypUnit: q.sypUnit }, ourFee.data ?? null, rate);
                            return (
                              <tr key={`${q.serviceId}-${p.currency}`}>
                                <td>
                                  {[q.providerName, q.serviceName].filter(Boolean).join(' · ')}
                                  {q.available === false ? <small className="ed-dash-line">{serverText(q.unavailableReason ?? '')}</small> : null}
                                </td>
                                <td className="ed-right ed-num">
                                  {priced ? money(p.price, p.currency) : tr('No price', 'لا يوجد سعر')}
                                  {priced && c.priceUsd != null && p.currency !== 'USD' ? (
                                    <small className="ed-dash-line" dir="ltr">≈ {money(c.priceUsd, 'USD')}</small>
                                  ) : null}
                                </td>
                                <td className="ed-right ed-num">{money(priced ? c.ourInPriceCurrency : null, p.currency)}</td>
                                <td className="ed-right ed-num" dir="ltr">{money(priced ? c.difference : null, p.currency)}</td>
                                <td className="ed-right ed-num" dir="ltr">{money(priced ? c.differenceUsd : null, 'USD')}</td>
                              </tr>
                            );
                          }),
                        )}
                      </tbody>
                    </table>
                  </div>
                ) : null}
                {!rate ? (
                  <small>{tr('No exchange rate is set, so pounds are not converted.', 'لا يوجد سعر صرف محدد، لذلك لا يتم تحويل الليرة.')}</small>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}
      </form>
    </section>
  );
}

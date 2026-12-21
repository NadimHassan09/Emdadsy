import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type FormEvent, type ReactElement } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { Button, createInternationalPhoneValue } from '@ds';
import { Button as Ds5Button, Icon, Page, PageHead } from '@ds5';

import { CompaniesApi } from '../api/companies';
import type { CreateOmsOrderInput } from '../api/oms';
import { OmsApi } from '../api/oms';
import { useAuth } from '../auth/AuthContext';
import { Combobox } from '../components/Combobox';
import { OmsOrderFormFields, SectionHeading, useOmsFormStock } from '../components/oms/OmsOrderFormFields';
import { useToast } from '../components/ToastProvider';
import { QK } from '../constants/query-keys';
import { companyFilterComboboxOptions } from '../lib/company-filter-options';
import { emptyOmsValues, omsFormProblem, type OmsOrderFormValues } from '../lib/oms-order-edit';
import { canAccessInternalTransfer } from '../lib/rbac';
import { phoneFromStoredValue } from '../../../shared/lib/recipient-contact';
import { streetForCreate } from '../../../shared/lib/order-street';
import {
  clearListUiCache,
  readListUiCache,
  writeListUiCache,
} from '../../../shared/design-system-next/hooks/listUiCache';
import { tr } from '../lib/ui-text';

/** The unfinished order kept while the user looks at another page. */
type OmsCreateDraft = Partial<Omit<OmsOrderFormValues, 'recipientPhone'>> & {
  recipientPhone?: string;
  recipientPhoneCountry?: string;
};

const OMS_CREATE_DRAFT_KEY = 'form:/orders/oms/new';

function valuesFromDraft(tenantCompanyId: string): OmsOrderFormValues {
  const base = emptyOmsValues(tenantCompanyId);
  const draft = readListUiCache<OmsCreateDraft>(OMS_CREATE_DRAFT_KEY);
  if (!draft) return base;
  const { recipientPhone, recipientPhoneCountry, ...rest } = draft;
  const phone = phoneFromStoredValue(recipientPhone, recipientPhoneCountry);
  return {
    ...base,
    ...rest,
    companyId: rest.companyId || base.companyId,
    shipDate: rest.shipDate || base.shipDate,
    lines: rest.lines?.length ? rest.lines : base.lines,
    recipientPhone: createInternationalPhoneValue(phone.countryIso, phone.nationalNumber),
  };
}

export function OmsOrderCreatePage(): ReactElement {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useAuth();
  const isAdmin = canAccessInternalTransfer(user?.role);

  const [values, setValues] = useState(() => valuesFromDraft(user?.tenantCompanyId ?? ''));
  const update = (patch: Partial<OmsOrderFormValues>) => setValues((prev) => ({ ...prev, ...patch }));
  const [contactSubmitted, setContactSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Stock shortages are informational only here — Approve is the stock gate.
  const stock = useOmsFormStock(values);

  const companies = useQuery({
    queryKey: QK.companies,
    queryFn: () => CompaniesApi.list(),
    staleTime: 10 * 60_000,
    enabled: isAdmin,
  });
  const clientOptions = useMemo(
    () =>
      companyFilterComboboxOptions(companies.data, tr('Select client…', 'اختر العميل…')).filter((o) => o.value !== ''),
    [companies.data],
  );

  const createMut = useMutation({
    mutationFn: (payload: CreateOmsOrderInput) => OmsApi.create(payload),
    onSuccess: (order) => {
      clearListUiCache(OMS_CREATE_DRAFT_KEY);
      toast.success(tr('OMS order created.', 'تم إنشاء طلب OMS.'));
      void qc.invalidateQueries({ queryKey: QK.omsOrders });
      void qc.invalidateQueries({ queryKey: QK.omsDashboard });
      navigate(`/orders/oms/${order.id}`);
    },
    onError: (err: Error) => setError(err.message || tr('Could not submit order.', 'تعذر إرسال الطلب.')),
  });

  useEffect(() => {
    writeListUiCache<OmsCreateDraft>(OMS_CREATE_DRAFT_KEY, {
      ...values,
      recipientPhone: values.recipientPhone.e164 || values.recipientPhone.nationalNumber,
      recipientPhoneCountry: values.recipientPhone.countryIso,
    });
  }, [values]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setContactSubmitted(true);
    // M2-08: the street is optional. The map pin is optional too.
    const problem = omsFormProblem(values);
    setError(problem);
    if (problem) return;
    createMut.mutate({
      companyId: values.companyId,
      requiredShipDate: values.shipDate,
      recipientName: values.recipientName.trim(),
      recipientPhone: values.recipientPhone.e164 || undefined,
      city: values.city.trim(),
      district: values.district.trim(),
      addressLine1: values.addressLine1.trim(),
      addressLine2: streetForCreate(values.addressLine2),
      shippingReceiverLat: values.deliveryLat.trim() ? Number(values.deliveryLat) : undefined,
      shippingReceiverLng: values.deliveryLng.trim() ? Number(values.deliveryLng) : undefined,
      notes: values.notes.trim() || undefined,
      paymentMethod: values.paymentMethod || undefined,
      currency: 'USD',
      lines: values.lines
        .filter((l) => l.productId && Number(l.requestedQuantity) > 0)
        .map((l) => ({
          productId: l.productId,
          requestedQuantity: Number(l.requestedQuantity),
          unitPrice: Number(l.unitPrice),
        })),
      shippingPhoneCountry: values.recipientPhone.countryIso || undefined,
    });
  };

  const loading = createMut.isPending;

  return (
    <Page>
      <div className="mx-auto w-full max-w-4xl space-y-3">
        <nav aria-label={tr('Breadcrumb', 'مسار التنقل')}>
          <Link to="/orders/oms" className="ed-back">
            <Icon name="chevron-left" />{tr('Back to online orders', 'العودة إلى الطلبات الإلكترونية')}</Link>
        </nav>
        <PageHead title={tr('New online order', 'طلب إلكتروني جديد')} subtitle={tr('Create an order from your store channel.', 'أنشئ طلبًا من قناة متجرك.')} />
      </div>

      <form id="create-admin-oms" onSubmit={submit} className="mx-auto w-full max-w-4xl space-y-4">
        {error ? (
          <p
            className="rounded-lg border border-status-danger-border bg-status-danger-bg px-3 py-2 text-sm text-status-danger-fg"
            role="alert"
          >
            {error}
          </p>
        ) : null}

        {isAdmin ? (
          <section className="ed-card ed-card-body space-y-5">
            <SectionHeading title={tr('Client', 'العميل')} />
            <Combobox
              label={tr('Client', 'العميل')}
              value={values.companyId}
              onChange={(companyId) => update({ companyId })}
              options={clientOptions}
              placeholder={tr('Select client…', 'اختر العميل…')}
              disabled={loading}
            />
          </section>
        ) : null}

        <OmsOrderFormFields
          values={values}
          onChange={update}
          stock={stock}
          loading={loading}
          submitted={contactSubmitted}
        />

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border-subtle pt-6">
          <Button
            type="button"
            variant="ghost"
            disabled={loading}
            onClick={() => navigate('/orders/oms')}
          >{tr('Cancel', 'إلغاء')}</Button>
          <Ds5Button
            type="submit"
            form="create-admin-oms"
            variant="primary"
            icon="check"
            disabled={loading}
            aria-busy={loading}
          >{tr('Submit for approval', 'إرسال للموافقة')}</Ds5Button>
        </div>
      </form>
    </Page>
  );
}

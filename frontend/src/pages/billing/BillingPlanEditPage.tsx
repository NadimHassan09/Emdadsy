import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { BillingApi, type BillingPlanRow } from '../../api/billing';
import { useAuth } from '../../auth/AuthContext';
import { Button } from '../../components/Button';
import { PlanFields } from '../../components/billing/PlanFields';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/ToastProvider';
import { QK } from '../../constants/query-keys';
import {
  PLAN_CHANGE_WARNING_AR,
  PLAN_CHANGE_WARNING_EN,
  emptyPlanForm,
  planFormFromPlan,
  planPayload,
  planPayloadWithoutPrices,
  planPricesChanged,
  planPricesHidden,
  validatePlanForm,
  type PlanForm,
  type PlanFormErrors,
} from '../../lib/billing-plan-form';
import { MODAL_CANCEL_BUTTON_CLASS } from '../../lib/modal-button-styles';
import { Alert, AppPageHeader, Breadcrumb, Card, Skeleton } from '@ds';

const FORM_ID = 'billing-plan-edit-form';

/**
 * FIN-0066 / FIN-0068 / FIN-0129: edit a client's plan with the redesigned form. A price change is
 * confirmed after a warning: it creates a settlement with the items already eligible under the
 * old plan (Milestone 10 builds it).
 */
export function BillingPlanEditPage() {
  const { clientId = '' } = useParams<{ clientId: string }>();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { user } = useAuth();
  const isArabic =
    typeof window !== 'undefined' &&
    (window.localStorage.getItem('wms-ui-language') === 'AR' || document.documentElement.dir === 'rtl');
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const canMutate = user?.role === 'super_admin' || user?.role === 'wh_manager';

  const [form, setForm] = useState<PlanForm>(emptyPlanForm);
  const [errors, setErrors] = useState<PlanFormErrors>({});
  const [autoRenew, setAutoRenew] = useState(true);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const detailQuery = useQuery({
    queryKey: QK.billing.planDetail(clientId),
    queryFn: () => BillingApi.getPlanDetailByClient(clientId),
    enabled: !!clientId && canMutate,
  });

  const plan = detailQuery.data?.plan ?? null;
  const company = detailQuery.data?.company;
  const pricesHidden = planPricesHidden(plan);
  const original = useMemo(() => planFormFromPlan(plan), [plan]);

  useEffect(() => {
    if (!plan) return;
    setForm(planFormFromPlan(plan));
    setAutoRenew(plan.autoRenew !== false);
  }, [plan]);

  const done = (saved: BillingPlanRow) => {
    setConfirmOpen(false);
    toast.success(
      saved.planChange
        ? t('Plan saved. A settlement was requested for the items under the old plan.', 'تم حفظ الخطة وطُلبت تسوية للعناصر حسب الخطة القديمة.')
        : t('Billing plan saved.', 'تم حفظ خطة الفوترة.'),
    );
    void qc.invalidateQueries({ queryKey: QK.billing.plans });
    void qc.invalidateQueries({ queryKey: QK.billing.planDetail(clientId) });
    navigate(`/billing/plans/${clientId}`);
  };

  const saveMut = useMutation({
    mutationFn: async () => {
      if (plan && pricesHidden) return BillingApi.updatePlan(plan.id, { ...planPayloadWithoutPrices(form), autoRenew });
      const payload = { ...planPayload(form), autoRenew };
      if (plan) return BillingApi.updatePlan(plan.id, payload);
      // A company created before Milestone 8 without a plan gets one here.
      return BillingApi.createPlan({ companyId: clientId, ...payload });
    },
    onSuccess: done,
    onError: (err: Error) => toast.error(err.message),
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const found = validatePlanForm(form);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      toast.error(t('Please fix the highlighted fields.', 'يرجى تصحيح الحقول المحددة.'));
      return;
    }
    if (plan && planPricesChanged(original, form)) {
      setConfirmOpen(true);
      return;
    }
    saveMut.mutate();
  };

  const pageTitle = company
    ? `${t('Edit plan', 'تعديل الخطة')} — ${company.name}`
    : t('Edit billing plan', 'تعديل خطة الفوترة');

  if (!canMutate) {
    return (
      <div className="space-y-4">
        <Breadcrumb items={[{ label: t('Billing plans', 'خطط الفوترة'), href: '/billing/plans' }, { label: t('Edit plan', 'تعديل الخطة') }]} />
        <Alert variant="error" title={t('You do not have permission to edit billing plans.', 'ليست لديك صلاحية تعديل خطط الفوترة.')} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="sticky top-0 z-sticky -mx-3 border-b border-border bg-[var(--surface-page)]/95 px-3 py-3 backdrop-blur-sm sm:-mx-4 sm:px-4">
        <Breadcrumb
          className="mb-3"
          items={[
            { label: t('Billing plans', 'خطط الفوترة'), href: '/billing/plans' },
            ...(company ? [{ label: company.name, href: `/billing/plans/${clientId}` }] : []),
            { label: t('Edit', 'تعديل') },
          ]}
        />
        <AppPageHeader
          title={pageTitle}
          description={t(
            'Subscription per cycle, the fulfillment rule of each order type and the COD fee.',
            'الاشتراك لكل دورة، وقاعدة رسوم كل نوع طلب، ورسوم الدفع عند الاستلام.',
          )}
          actions={
            detailQuery.data ? (
              <>
                <Button
                  type="button"
                  variant="danger"
                  onClick={() => navigate(`/billing/plans/${clientId}`)}
                  disabled={saveMut.isPending}
                >
                  {t('Cancel', 'إلغاء')}
                </Button>
                <Button type="submit" form={FORM_ID} variant="brand" loading={saveMut.isPending}>
                  {t('Save plan', 'حفظ الخطة')}
                </Button>
              </>
            ) : undefined
          }
        />
      </div>

      {detailQuery.isPending ? (
        <Card padding="lg" elevation="flat">
          <div className="space-y-3">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-10 w-full" />
          </div>
        </Card>
      ) : null}
      {detailQuery.isError ? <Alert variant="error" title={t('Could not load billing plan.', 'تعذر تحميل خطة الفوترة.')} /> : null}

      {detailQuery.data ? (
        <Card padding="lg" elevation="flat">
          {!plan ? (
            <Alert
              className="mb-4"
              variant="warning"
              title={t('This client has no plan yet', 'لا توجد خطة لهذا العميل بعد')}
              description={t('Saving creates its plan and first cycle.', 'الحفظ يُنشئ خطته ودورته الأولى.')}
            />
          ) : plan.hasRules === false ? (
            <Alert
              className="mb-4"
              variant="info"
              title={t('Plan from before the new billing model', 'خطة من قبل نموذج الفوترة الجديد')}
              description={t(
                'Its order rules are not set yet (shown as 0). Enter them and save.',
                'قواعد الطلبات غير محددة بعد (تظهر 0). أدخلها واحفظ.',
              )}
            />
          ) : null}
          <form id={FORM_ID} onSubmit={handleSubmit} noValidate className="space-y-4">
            <PlanFields
              value={form}
              errors={errors}
              isArabic={isArabic}
              disabled={saveMut.isPending}
              pricesHidden={pricesHidden}
              onChange={(next) => {
                setForm(next);
                setErrors({});
              }}
            />
            <label className="flex items-center gap-2 text-sm text-text-strong">
              <input
                type="checkbox"
                checked={autoRenew}
                onChange={(e) => setAutoRenew(e.target.checked)}
                disabled={saveMut.isPending}
              />
              {t('Start the next cycle automatically', 'بدء الدورة التالية تلقائياً')}
            </label>
          </form>
        </Card>
      ) : null}

      <Modal
        open={confirmOpen}
        onClose={() => !saveMut.isPending && setConfirmOpen(false)}
        title={t('Change the plan now?', 'تغيير الخطة الآن؟')}
        widthClass="max-w-lg"
        footer={
          <>
            <Button
              variant="danger"
              className={MODAL_CANCEL_BUTTON_CLASS}
              type="button"
              onClick={() => setConfirmOpen(false)}
              disabled={saveMut.isPending}
            >
              {t('Cancel', 'إلغاء')}
            </Button>
            <Button type="button" variant="brand" loading={saveMut.isPending} onClick={() => saveMut.mutate()}>
              {t('Change plan and request settlement', 'تغيير الخطة وطلب التسوية')}
            </Button>
          </>
        }
      >
        <Alert variant="warning" title={t('A settlement will be created', 'ستُنشأ تسوية')} description={t(PLAN_CHANGE_WARNING_EN, PLAN_CHANGE_WARNING_AR)} />
      </Modal>
    </div>
  );
}

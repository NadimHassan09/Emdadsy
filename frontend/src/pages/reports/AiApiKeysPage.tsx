import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Alert, Badge, Card } from '@ds';

import { useToast } from '../../components/ToastProvider';

import {
  AiReportsApi,
  type AiProviderType,
  type SafeAiProviderView,
} from '../../api/ai-reports';
import { useAuth } from '../../auth/AuthContext';
import { Button } from '../../components/Button';
import { ConfirmModal } from '../../components/ConfirmModal';
import { ProviderFormModal } from '../../components/reports/ProviderFormModal';
import {
  canManageAiApiKeys,
  moveItemByDelta,
  reorderItemsById,
} from '../../lib/m1-09-ai-reports-helpers';

const QK_PROVIDERS = ['ai-reports', 'providers'] as const;
const QK_CATALOG = ['ai-reports', 'provider-catalog'] as const;
const QK_STATUS = ['ai-reports', 'provider-status'] as const;

export function AiApiKeysPage() {
  const { isArabic } = useOutletContext<{ isArabic: boolean }>();
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const toast = useToast();
  const { user } = useAuth();
  const qc = useQueryClient();

  const allowed = canManageAiApiKeys(user?.role);

  const [ordered, setOrdered] = useState<SafeAiProviderView[]>([]);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SafeAiProviderView | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SafeAiProviderView | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);

  const catalogQuery = useQuery({
    queryKey: QK_CATALOG,
    queryFn: AiReportsApi.providerCatalog,
    enabled: allowed,
    staleTime: 10 * 60_000,
  });

  const providersQuery = useQuery({
    queryKey: QK_PROVIDERS,
    queryFn: AiReportsApi.listProviders,
    enabled: allowed,
  });

  useEffect(() => {
    if (providersQuery.data) {
      setOrdered(providersQuery.data);
    }
  }, [providersQuery.data]);

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: QK_PROVIDERS });
    void qc.invalidateQueries({ queryKey: QK_STATUS });
  };

  const createMut = useMutation({
    mutationFn: AiReportsApi.createProvider,
    onSuccess: () => {
      toast.success(t('AI provider API key saved.', 'تم حفظ مفتاح مزود الذكاء الاصطناعي.'));
      setModalOpen(false);
      setEditing(null);
      invalidateAll();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const updateMut = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Parameters<typeof AiReportsApi.updateProvider>[1] }) =>
      AiReportsApi.updateProvider(id, body),
    onSuccess: () => {
      toast.success(t('AI provider updated.', 'تم تحديث إعدادات المزود.'));
      setModalOpen(false);
      setEditing(null);
      invalidateAll();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteMut = useMutation({
    mutationFn: AiReportsApi.deleteProvider,
    onSuccess: () => {
      toast.success(t('AI provider deleted.', 'تم حذف المزود.'));
      setDeleteTarget(null);
      invalidateAll();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const reorderMut = useMutation({
    mutationFn: AiReportsApi.reorderProviders,
    onSuccess: (updatedList) => {
      setOrdered(updatedList);
      toast.success(t('Provider priority order saved.', 'تم حفظ ترتيب الأولوية.'));
      invalidateAll();
    },
    onError: (e: Error) => {
      toast.error(e.message);
      if (providersQuery.data) setOrdered(providersQuery.data);
    },
  });

  const testMut = useMutation({
    mutationFn: (id: string) => AiReportsApi.testProvider(id),
    onMutate: (id) => setTestingId(id),
    onSuccess: ({ result }) => {
      if (result.ok) {
        toast.success(`${result.message} (${result.latencyMs} ms)`);
      } else {
        toast.error(result.message);
      }
      invalidateAll();
    },
    onError: (e: Error) => toast.error(e.message),
    onSettled: () => setTestingId(null),
  });

  if (!allowed) {
    return (
      <Alert
        variant="warning"
        title={t('Restricted to Super Admin', 'محصور بمدير النظام الأعلى')}
        description={t(
          'Managing AI provider API keys is restricted to super administrators.',
          'إدارة مفاتيح API لمزودي الذكاء الاصطناعي مقتصرة على مدير النظام الأعلى فقط.',
        )}
      />
    );
  }

  const commitOrder = (nextList: SafeAiProviderView[]) => {
    setOrdered(nextList);
    reorderMut.mutate(nextList.map((p) => p.id));
  };

  const handleDrop = (targetId: string) => {
    if (!draggingId || draggingId === targetId) {
      setDraggingId(null);
      setDragOverId(null);
      return;
    }
    const nextList = reorderItemsById(ordered, draggingId, targetId);
    setDraggingId(null);
    setDragOverId(null);
    commitOrder(nextList);
  };

  const handleSubmitForm = (payload: {
    providerType: AiProviderType;
    displayName?: string;
    baseUrl?: string;
    model: string;
    apiKey?: string;
    enabled: boolean;
  }) => {
    if (editing) {
      updateMut.mutate({
        id: editing.id,
        body: {
          displayName: payload.displayName,
          baseUrl: payload.baseUrl,
          model: payload.model,
          apiKey: payload.apiKey,
          enabled: payload.enabled,
        },
      });
    } else {
      createMut.mutate(payload);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-text-strong">
            {t('AI Provider API Keys', 'مفاتيح API لمزودي الذكاء الاصطناعي')}
          </h2>
          <p className="mt-1 text-sm text-text-muted">
            {t(
              'These API keys power the AI reporting service. Drag and drop rows to set provider priority — the top enabled provider is used first, with automatic fallback if it fails.',
              'تُستخدم هذه المفاتيح في خدمة التقارير الذكية. اسحب وأفلت الصفوف لتحديد أولوية المزودين — يُستخدم المزود الأعلى أولاً مع انتقال تلقائي للتالي عند التعذر.',
            )}
          </p>
        </div>
        <Button
          variant="primary"
          onClick={() => {
            setEditing(null);
            setModalOpen(true);
          }}
        >
          {t('+ Add New API Key', '+ إضافة مفتاح API جديد')}
        </Button>
      </div>

      {providersQuery.isError ? (
        <Alert
          variant="error"
          title={t('Failed to load AI providers', 'تعذر تحميل مزودي الذكاء الاصطناعي')}
          description={(providersQuery.error as Error)?.message}
        />
      ) : null}

      <Card padding="none" className="overflow-hidden">
        {providersQuery.isLoading ? (
          <div className="p-8 text-center text-sm text-text-muted">
            {t('Loading configured providers…', 'جاري تحميل المزودين…')}
          </div>
        ) : ordered.length === 0 ? (
          <div className="p-10 text-center">
            <i className="fa-solid fa-key mb-3 text-2xl text-text-faint" aria-hidden="true" />
            <p className="text-sm font-medium text-text-strong">
              {t('No AI providers configured yet', 'لا توجد مفاتيح AI مُعدة بعد')}
            </p>
            <p className="mt-1 text-xs text-text-muted">
              {t(
                'Add a Google Gemini, Groq, Anthropic, OpenAI, or Custom OpenAI-compatible provider to start generating AI reports.',
                'أضف مفتاحاً لـ Google Gemini أو Groq أو Anthropic أو OpenAI أو مزوداً مخصصاً للبدء بتوليد التقارير الذكية.',
              )}
            </p>
            <div className="mt-4">
              <Button
                variant="primary"
                onClick={() => {
                  setEditing(null);
                  setModalOpen(true);
                }}
              >
                {t('+ Add New API Key', '+ إضافة مفتاح API جديد')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border bg-surface-panel text-left text-xs font-semibold uppercase tracking-wide text-text-muted">
                  <th className="px-3 py-3">{t('Priority', 'الأولوية')}</th>
                  <th className="px-3 py-3">{t('Provider', 'المزود')}</th>
                  <th className="px-3 py-3">{t('Model & Endpoint', 'النموذج والرابط')}</th>
                  <th className="px-3 py-3">{t('API Key', 'مفتاح API')}</th>
                  <th className="px-3 py-3">{t('Status', 'الحالة')}</th>
                  <th className="px-3 py-3 text-right">{t('Actions', 'إجراءات')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {ordered.map((provider, index) => {
                  const isDragging = draggingId === provider.id;
                  const isDragOver = dragOverId === provider.id && draggingId !== provider.id;
                  const isTesting = testingId === provider.id;

                  return (
                    <tr
                      key={provider.id}
                      data-testid={`ai-provider-row-${provider.id}`}
                      draggable
                      onDragStart={() => setDraggingId(provider.id)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (dragOverId !== provider.id) setDragOverId(provider.id);
                      }}
                      onDragLeave={() => {
                        if (dragOverId === provider.id) setDragOverId(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleDrop(provider.id);
                      }}
                      onDragEnd={() => {
                        setDraggingId(null);
                        setDragOverId(null);
                      }}
                      className={`transition ${
                        isDragging
                          ? 'opacity-50'
                          : isDragOver
                            ? 'bg-brand-50/60 dark:bg-brand-950/30'
                            : 'hover:bg-surface-panel/60'
                      }`}
                    >
                      <td className="whitespace-nowrap px-3 py-3">
                        <div className="flex items-center gap-2">
                          <span
                            className="cursor-grab text-text-faint hover:text-text-body"
                            title={t('Drag to reorder priority', 'اسحب لتغيير الأولوية')}
                            aria-label={t('Drag handle', 'مقبض السحب')}
                          >
                            <i className="fa-solid fa-grip-vertical" aria-hidden="true" />
                          </span>
                          <Badge tone={index === 0 ? 'success' : 'neutral'} size="xs">
                            #{index + 1}
                            {index === 0 ? ` · ${t('Primary', 'أساسي')}` : ''}
                          </Badge>
                          <div className="flex flex-col">
                            <button
                              type="button"
                              disabled={index === 0 || reorderMut.isPending}
                              onClick={() => commitOrder(moveItemByDelta(ordered, provider.id, -1))}
                              className="text-[10px] leading-none text-text-muted hover:text-text-strong disabled:opacity-30"
                              aria-label={t('Move up', 'تحريك لأعلى')}
                            >
                              ▲
                            </button>
                            <button
                              type="button"
                              disabled={index === ordered.length - 1 || reorderMut.isPending}
                              onClick={() => commitOrder(moveItemByDelta(ordered, provider.id, 1))}
                              className="text-[10px] leading-none text-text-muted hover:text-text-strong disabled:opacity-30"
                              aria-label={t('Move down', 'تحريك لأسفل')}
                            >
                              ▼
                            </button>
                          </div>
                        </div>
                      </td>

                      <td className="px-3 py-3">
                        <div className="font-medium text-text-strong">{provider.displayName}</div>
                        <div className="flex items-center gap-1.5 text-xs text-text-muted">
                          <span className="uppercase">{provider.providerType}</span>
                          {!provider.enabled ? (
                            <Badge tone="neutral" size="xs">
                              {t('Disabled', 'معطل')}
                            </Badge>
                          ) : null}
                        </div>
                      </td>

                      <td className="px-3 py-3">
                        <div className="font-mono text-xs font-medium text-text-strong">
                          {provider.model}
                        </div>
                        {provider.baseUrl ? (
                          <div className="max-w-[240px] truncate font-mono text-[11px] text-text-muted">
                            {provider.baseUrl}
                          </div>
                        ) : null}
                      </td>

                      <td className="whitespace-nowrap px-3 py-3 font-mono text-xs text-text-body">
                        {provider.apiKeyMasked ?? (
                          <span className="text-text-faint">{t('None', 'بدون مفتاح')}</span>
                        )}
                      </td>

                      <td className="px-3 py-3">
                        {provider.lastTestStatus === 'success' ? (
                          <Badge tone="success" size="xs">
                            {t('Connected', 'متصل')}
                          </Badge>
                        ) : provider.lastTestStatus === 'failed' ? (
                          <div className="space-y-0.5">
                            <Badge tone="danger" size="xs">
                              {t('Failed', 'فشل الاتصال')}
                            </Badge>
                            {provider.lastTestError ? (
                              <div
                                className="max-w-[200px] truncate text-[11px] text-status-error-fg"
                                title={provider.lastTestError}
                              >
                                {provider.lastTestError}
                              </div>
                            ) : null}
                          </div>
                        ) : (
                          <Badge tone="neutral" size="xs">
                            {t('Not tested', 'غير مختبر')}
                          </Badge>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-3 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={isTesting}
                            disabled={Boolean(testingId && !isTesting)}
                            onClick={() => testMut.mutate(provider.id)}
                          >
                            {t('Test Connection', 'اختبار الاتصال')}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setEditing(provider);
                              setModalOpen(true);
                            }}
                          >
                            {t('Edit', 'تعديل')}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-status-error-fg"
                            onClick={() => setDeleteTarget(provider)}
                          >
                            {t('Delete', 'حذف')}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ProviderFormModal
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setEditing(null);
        }}
        catalog={catalogQuery.data ?? []}
        editing={editing}
        saving={createMut.isPending || updateMut.isPending}
        isArabic={isArabic}
        onSubmit={handleSubmitForm}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={t('Delete AI Provider?', 'حذف مزود الذكاء الاصطناعي؟')}
        confirmLabel={t('Delete', 'حذف')}
        danger
        loading={deleteMut.isPending}
        onConfirm={() => {
          if (deleteTarget) deleteMut.mutate(deleteTarget.id);
        }}
        onClose={() => setDeleteTarget(null)}
      >
        {t(
          `Remove "${deleteTarget?.displayName ?? ''}" and its encrypted API key? Remaining providers will automatically shift up in priority.`,
          `هل تريد حذف "${deleteTarget?.displayName ?? ''}" ومفتاحه المشفر؟ سترتفع أولوية المزودين المتبقين تلقائياً.`,
        )}
      </ConfirmModal>
    </div>
  );
}

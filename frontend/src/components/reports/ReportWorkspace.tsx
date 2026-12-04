import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Badge, Card } from '@ds';

import { useToast } from '../ToastProvider';

import {
  AiReportsApi,
  type AiReportRunItem,
  type CustomReportTemplate,
} from '../../api/ai-reports';
import { useAuth } from '../../auth/AuthContext';
import { useDefaultWarehouseId } from '../../hooks/useDefaultWarehouse';
import {
  canGenerateAiReports,
  canManageAiApiKeys,
  formatBytes,
  formatDurationMs,
} from '../../lib/m1-09-ai-reports-helpers';
import { Button } from '../Button';
import { ConfirmModal } from '../ConfirmModal';
import { CreateTemplateModal } from './CreateTemplateModal';
import { GenerateReportModal } from './GenerateReportModal';

interface ReportWorkspaceProps {
  isArabic: boolean;
}

const QK_TEMPLATES = ['ai-reports', 'templates'] as const;
const QK_RUNS = ['ai-reports', 'runs'] as const;
const QK_SCHEMA = ['ai-reports', 'schema'] as const;
const QK_STATUS = ['ai-reports', 'provider-status'] as const;

export function ReportWorkspace({ isArabic }: ReportWorkspaceProps) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const toast = useToast();
  const { user } = useAuth();
  const qc = useQueryClient();
  const { warehouseId } = useDefaultWarehouseId();

  const canGenerate = canGenerateAiReports(user?.role);
  const canManageKeys = canManageAiApiKeys(user?.role);

  const [genOpen, setGenOpen] = useState(false);
  const [genInitial, setGenInitial] = useState<
    { mode: 'template'; key: string } | { mode: 'custom' } | null
  >(null);

  const [tplModalOpen, setTplModalOpen] = useState(false);
  const [editingTpl, setEditingTpl] = useState<CustomReportTemplate | null>(null);
  const [deleteTplTarget, setDeleteTplTarget] = useState<CustomReportTemplate | null>(null);
  const [deleteRunTarget, setDeleteRunTarget] = useState<AiReportRunItem | null>(null);

  const statusQuery = useQuery({
    queryKey: QK_STATUS,
    queryFn: AiReportsApi.providerStatus,
  });

  const templatesQuery = useQuery({
    queryKey: QK_TEMPLATES,
    queryFn: AiReportsApi.listTemplates,
  });

  const runsQuery = useQuery({
    queryKey: QK_RUNS,
    queryFn: () => AiReportsApi.listRuns(50),
  });

  const schemaQuery = useQuery({
    queryKey: QK_SCHEMA,
    queryFn: AiReportsApi.schema,
    enabled: tplModalOpen,
    staleTime: 10 * 60_000,
  });

  const createTplMut = useMutation({
    mutationFn: AiReportsApi.createTemplate,
    onSuccess: () => {
      toast.success(t('Report template created.', 'تم إنشاء قالب التقرير.'));
      setTplModalOpen(false);
      setEditingTpl(null);
      void qc.invalidateQueries({ queryKey: QK_TEMPLATES });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const updateTplMut = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Parameters<typeof AiReportsApi.updateTemplate>[1] }) =>
      AiReportsApi.updateTemplate(id, body),
    onSuccess: () => {
      toast.success(t('Report template updated.', 'تم تحديث قالب التقرير.'));
      setTplModalOpen(false);
      setEditingTpl(null);
      void qc.invalidateQueries({ queryKey: QK_TEMPLATES });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteTplMut = useMutation({
    mutationFn: AiReportsApi.deleteTemplate,
    onSuccess: () => {
      toast.success(t('Report template deleted.', 'تم حذف قالب التقرير.'));
      setDeleteTplTarget(null);
      void qc.invalidateQueries({ queryKey: QK_TEMPLATES });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteRunMut = useMutation({
    mutationFn: AiReportsApi.deleteRun,
    onSuccess: () => {
      toast.success(t('Generated report removed.', 'تم حذف التقرير من السجل.'));
      setDeleteRunTarget(null);
      void qc.invalidateQueries({ queryKey: QK_RUNS });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const providerConfigured = Boolean(statusQuery.data?.configured);
  const builtinReports = templatesQuery.data?.builtin ?? [];
  const customTemplates = templatesQuery.data?.custom ?? [];
  const runs = runsQuery.data ?? [];

  const openGenerate = (
    initial: { mode: 'template'; key: string } | { mode: 'custom' } | null = null,
  ) => {
    setGenInitial(initial);
    setGenOpen(true);
  };

  return (
    <div className="space-y-6">
      {/* Header actions */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-text-strong">
            {t('AI Reports Workspace', 'مساحة عمل التقارير الذكية')}
          </h2>
          <p className="mt-1 text-sm text-text-muted">
            {t(
              'Generate built-in reports, design custom reports with the AI assistant, save reusable templates, and download PDF, Excel, or CSV files.',
              'ولّد التقارير المدمجة، أو صمّم تقارير مخصصة عبر مساعد الذكاء الاصطناعي، واحفظ القوالب المتكررة وحمّلها بصيغ PDF أو Excel أو CSV.',
            )}
          </p>
        </div>

        {canGenerate ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setEditingTpl(null);
                setTplModalOpen(true);
              }}
            >
              {t('Create Report Template', 'إنشاء قالب تقرير')}
            </Button>
            <Button variant="primary" onClick={() => openGenerate(null)}>
              {t('Generate Report', 'توليد تقرير')}
            </Button>
          </div>
        ) : null}
      </div>

      {/* Active provider status banner */}
      {!statusQuery.isLoading && !providerConfigured ? (
        <Alert
          variant="warning"
          title={t('AI Provider Required', 'يلزم إعداد مزود ذكاء اصطناعي')}
          description={
            canManageKeys ? (
              <span>
                {t(
                  'No active AI provider is configured yet. Add and test an API key in ',
                  'لا يوجد مزود ذكاء اصطناعي مفعّل بعد. أضف واختبر مفتاح API من ',
                )}
                <Link to="/reports/api-keys" className="font-semibold underline">
                  {t('API Keys', 'مفاتيح API')}
                </Link>
                .
              </span>
            ) : (
              t(
                'No active AI provider is configured yet. Ask a Super Admin to configure an API key under Reports → API Keys.',
                'لا يوجد مزود ذكاء اصطناعي مفعّل بعد. اطلب من مدير النظام الأعلى إعداد مفتاح API في التقارير ← مفاتيح API.',
              )
            )
          }
        />
      ) : statusQuery.data?.defaultProvider ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-panel px-4 py-2.5 text-xs text-text-body">
          <div className="flex items-center gap-2">
            <Badge tone="success" size="xs">
              {t('AI Ready', 'الذكاء الاصطناعي جاهز')}
            </Badge>
            <span>
              {t('Primary provider:', 'المزود الأساسي:')}{' '}
              <strong className="font-mono text-text-strong">
                {statusQuery.data.defaultProvider}
              </strong>
            </span>
          </div>
          {canGenerate ? (
            <button
              type="button"
              onClick={() => openGenerate({ mode: 'custom' })}
              className="font-semibold text-brand-700 hover:underline dark:text-brand-300"
            >
              {t('Ask AI for a custom report →', 'اطلب تقريراً مخصصاً من الذكاء الاصطناعي ←')}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Generated Reports History */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-text-strong">
            {t('Generated Reports', 'التقارير المولّدة')} ({runs.length})
          </h3>
        </div>

        <Card padding="none" className="overflow-hidden">
          {runsQuery.isLoading ? (
            <div className="p-6 text-center text-sm text-text-muted">
              {t('Loading generated reports…', 'جاري تحميل سجل التقارير…')}
            </div>
          ) : runs.length === 0 ? (
            <div className="p-8 text-center">
              <i className="fa-solid fa-file-lines mb-2 text-2xl text-text-faint" aria-hidden="true" />
              <p className="text-sm font-medium text-text-strong">
                {t('No reports generated yet', 'لم يتم توليد أي تقارير بعد')}
              </p>
              <p className="mt-1 text-xs text-text-muted">
                {t(
                  'Click "Generate Report" to run a built-in report or describe a custom report to the AI assistant.',
                  'اضغط "توليد تقرير" لتشغيل تقرير مدمج أو وصف تقرير مخصص لمساعد الذكاء الاصطناعي.',
                )}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-border bg-surface-panel text-left text-xs font-semibold uppercase tracking-wide text-text-muted">
                    <th className="px-4 py-3">{t('Report Name', 'اسم التقرير')}</th>
                    <th className="px-4 py-3">{t('Type', 'النوع')}</th>
                    <th className="px-4 py-3">{t('Format', 'الصيغة')}</th>
                    <th className="px-4 py-3">{t('Status', 'الحالة')}</th>
                    <th className="px-4 py-3">{t('Created', 'تاريخ الإنشاء')}</th>
                    <th className="px-4 py-3 text-right">{t('Actions', 'إجراءات')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {runs.map((run) => (
                    <tr key={run.id} className="hover:bg-surface-panel/60">
                      <td className="px-4 py-3">
                        <div className="font-medium text-text-strong">{run.title}</div>
                        <div className="text-[11px] text-text-muted">
                          {run.providerName ? `${run.providerName} (${run.model ?? ''})` : ''}
                          {run.rowCount != null ? ` · ${run.rowCount} ${t('rows', 'صف')}` : ''}
                          {run.fileSize ? ` · ${formatBytes(run.fileSize)}` : ''}
                          {run.durationMs ? ` · ${formatDurationMs(run.durationMs)}` : ''}
                        </div>
                        {run.status === 'failed' && run.errorMessage ? (
                          <div className="mt-0.5 text-[11px] text-status-error-fg">
                            {run.errorMessage}
                          </div>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs capitalize text-text-body">
                        {run.sourceType === 'builtin'
                          ? t('Built-in', 'مدمج')
                          : run.sourceType === 'template'
                            ? t('Custom Template', 'قالب مخصص')
                            : t('Custom AI Chat', 'محادثة ذكية')}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <Badge tone="info" size="xs">
                          {run.outputFormat.toUpperCase()}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <Badge
                          tone={
                            run.status === 'completed'
                              ? 'success'
                              : run.status === 'failed'
                                ? 'danger'
                                : 'warning'
                          }
                          size="xs"
                        >
                          {run.status === 'completed'
                            ? t('Ready', 'جاهز')
                            : run.status === 'failed'
                              ? t('Failed', 'فشل')
                              : t('Running', 'قيد التوليد')}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-text-muted">
                        {new Date(run.createdAt).toLocaleString()}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {run.status === 'completed' ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() =>
                                void AiReportsApi.downloadRun(run.id, run.fileName ?? undefined).catch(
                                  (err: Error) => toast.error(err.message),
                                )
                              }
                            >
                              {t('Download', 'تحميل')}
                            </Button>
                          ) : null}
                          {canGenerate ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-status-error-fg"
                              onClick={() => setDeleteRunTarget(run)}
                            >
                              {t('Delete', 'حذف')}
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </section>

      {/* My Custom Reports (Saved Templates) */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-text-strong">
            {t('My Custom Reports', 'تقاريري المخصصة')} ({customTemplates.length})
          </h3>
        </div>

        {customTemplates.length === 0 ? (
          <Card padding="md" className="text-xs text-text-muted">
            {t(
              'No custom report templates saved yet. Use "Create Report Template" or save a report from the Custom AI Assistant.',
              'لا توجد قوالب تقارير مخصصة بعد. استخدم "إنشاء قالب تقرير" أو احفظ تقريراً من مساعد الذكاء الاصطناعي.',
            )}
          </Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {customTemplates.map((tpl) => (
              <Card key={tpl.id} padding="md" className="flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-semibold text-text-strong">{tpl.name}</h4>
                    <Badge tone="info" size="xs">
                      {tpl.source === 'chat' ? t('From AI Chat', 'من المحادثة') : t('Manual', 'يدوي')}
                    </Badge>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-text-muted">
                    {tpl.description || tpl.instructions}
                  </p>
                </div>
                {canGenerate ? (
                  <div className="flex items-center justify-between border-t border-border-subtle pt-2.5">
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => openGenerate({ mode: 'template', key: `custom:${tpl.id}` })}
                    >
                      {t('Generate', 'توليد')}
                    </Button>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setEditingTpl(tpl);
                          setTplModalOpen(true);
                        }}
                      >
                        {t('Edit', 'تعديل')}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-status-error-fg"
                        onClick={() => setDeleteTplTarget(tpl)}
                      >
                        {t('Delete', 'حذف')}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Built-in Reports */}
      <section className="space-y-2.5">
        <h3 className="text-sm font-semibold text-text-strong">
          {t('Built-in Reports', 'التقارير المدمجة')} ({builtinReports.length})
        </h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {builtinReports.map((rep) => (
            <Card key={rep.key} padding="md" className="flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h4 className="font-semibold text-text-strong">
                    {isArabic ? rep.nameAr : rep.name}
                  </h4>
                  <Badge tone="neutral" size="xs">
                    {rep.category}
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-text-muted">
                  {isArabic ? rep.descriptionAr : rep.description}
                </p>
              </div>
              {canGenerate ? (
                <div className="flex items-center justify-between border-t border-border-subtle pt-2.5">
                  <span className="font-mono text-[11px] uppercase text-text-faint">
                    {rep.supportedFormats.join(' · ')}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => openGenerate({ mode: 'template', key: `builtin:${rep.key}` })}
                  >
                    {t('Generate', 'توليد')}
                  </Button>
                </div>
              ) : null}
            </Card>
          ))}
        </div>
      </section>

      <GenerateReportModal
        open={genOpen}
        onClose={() => setGenOpen(false)}
        builtinReports={builtinReports}
        customTemplates={customTemplates}
        defaultWarehouseId={warehouseId || ''}
        initialSelection={genInitial}
        providerConfigured={providerConfigured}
        isArabic={isArabic}
        onGenerated={() => void qc.invalidateQueries({ queryKey: QK_RUNS })}
        onTemplateSaved={() => void qc.invalidateQueries({ queryKey: QK_TEMPLATES })}
      />

      <CreateTemplateModal
        open={tplModalOpen}
        onClose={() => {
          setTplModalOpen(false);
          setEditingTpl(null);
        }}
        schema={schemaQuery.data ?? []}
        editing={editingTpl}
        saving={createTplMut.isPending || updateTplMut.isPending}
        isArabic={isArabic}
        onSubmit={(payload) => {
          if (editingTpl) {
            updateTplMut.mutate({ id: editingTpl.id, body: payload });
          } else {
            createTplMut.mutate(payload);
          }
        }}
      />

      <ConfirmModal
        open={Boolean(deleteTplTarget)}
        title={t('Delete Report Template?', 'حذف قالب التقرير؟')}
        confirmLabel={t('Delete', 'حذف')}
        danger
        loading={deleteTplMut.isPending}
        onConfirm={() => {
          if (deleteTplTarget) deleteTplMut.mutate(deleteTplTarget.id);
        }}
        onClose={() => setDeleteTplTarget(null)}
      >
        {t(
          `Delete "${deleteTplTarget?.name ?? ''}"? Previously generated report files will remain in history.`,
          `هل تريد حذف القالب "${deleteTplTarget?.name ?? ''}"؟ ستبقى التقارير المولّدة سابقاً في السجل.`,
        )}
      </ConfirmModal>

      <ConfirmModal
        open={Boolean(deleteRunTarget)}
        title={t('Delete Generated Report?', 'حذف التقرير المولّد؟')}
        confirmLabel={t('Delete', 'حذف')}
        danger
        loading={deleteRunMut.isPending}
        onConfirm={() => {
          if (deleteRunTarget) deleteRunMut.mutate(deleteRunTarget.id);
        }}
        onClose={() => setDeleteRunTarget(null)}
      >
        {t(
          `Remove "${deleteRunTarget?.title ?? ''}" and delete its stored file?`,
          `هل تريد حذف التقرير "${deleteRunTarget?.title ?? ''}" وملفه المخزن؟`,
        )}
      </ConfirmModal>
    </div>
  );
}

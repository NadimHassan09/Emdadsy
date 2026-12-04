import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Badge } from '@ds';

import { useToast } from '../ToastProvider';

import {
  AiReportsApi,
  type AiReportChatSession,
  type AiReportRunItem,
  type BuiltinReportDefinition,
  type CustomReportTemplate,
  type ReportOutputFormat,
} from '../../api/ai-reports';
import { CompaniesApi } from '../../api/companies';
import { WarehousesApi } from '../../api/warehouses';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { SelectField } from '../SelectField';
import { TextField } from '../TextField';

interface GenerateReportModalProps {
  open: boolean;
  onClose: () => void;
  builtinReports: BuiltinReportDefinition[];
  customTemplates: CustomReportTemplate[];
  defaultWarehouseId: string;
  initialSelection?: { mode: 'template'; key: string } | { mode: 'custom' } | null;
  providerConfigured: boolean;
  isArabic: boolean;
  onGenerated: (run: AiReportRunItem) => void;
  onTemplateSaved: () => void;
}

export function GenerateReportModal({
  open,
  onClose,
  builtinReports,
  customTemplates,
  defaultWarehouseId,
  initialSelection,
  providerConfigured,
  isArabic,
  onGenerated,
  onTemplateSaved,
}: GenerateReportModalProps) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const toast = useToast();

  const [mode, setMode] = useState<'template' | 'custom'>('template');
  // Template selection value: "builtin:<key>" or "custom:<id>"
  const [selectedKey, setSelectedKey] = useState<string>('');
  const [format, setFormat] = useState<ReportOutputFormat>('pdf');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [warehouseId, setWarehouseId] = useState(defaultWarehouseId);

  // Custom AI Chat state
  const [chatSession, setChatSession] = useState<AiReportChatSession | null>(null);
  const [chatInput, setChatInput] = useState('');
  const [chatFormat, setChatFormat] = useState<ReportOutputFormat>('pdf');
  const [saveTplOpen, setSaveTplOpen] = useState(false);
  const [saveTplName, setSaveTplName] = useState('');
  const [saveTplDesc, setSaveTplDesc] = useState('');

  // Voice STT state
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const companiesQuery = useQuery({
    queryKey: ['companies', 'ai-report-filter'],
    queryFn: () => CompaniesApi.list(),
    enabled: open,
    staleTime: 5 * 60_000,
  });

  const warehousesQuery = useQuery({
    queryKey: ['warehouses', 'ai-report-filter'],
    queryFn: () => WarehousesApi.list(),
    enabled: open,
    staleTime: 5 * 60_000,
  });

  useEffect(() => {
    if (!open) return;
    setWarehouseId(defaultWarehouseId);
    setVoiceError(null);
    if (initialSelection?.mode === 'custom') {
      setMode('custom');
    } else if (initialSelection?.mode === 'template') {
      setMode('template');
      setSelectedKey(initialSelection.key);
    } else {
      setMode('template');
      if (!selectedKey && builtinReports[0]) {
        setSelectedKey(`builtin:${builtinReports[0].key}`);
      }
    }
  }, [open, initialSelection, defaultWarehouseId, builtinReports]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatSession?.messagesJson]);

  const selectedBuiltin = useMemo(() => {
    if (!selectedKey.startsWith('builtin:')) return null;
    const key = selectedKey.slice('builtin:'.length);
    return builtinReports.find((r) => r.key === key) ?? null;
  }, [selectedKey, builtinReports]);

  const selectedCustom = useMemo(() => {
    if (!selectedKey.startsWith('custom:')) return null;
    const id = selectedKey.slice('custom:'.length);
    return customTemplates.find((r) => r.id === id) ?? null;
  }, [selectedKey, customTemplates]);

  const availableFormats: ReportOutputFormat[] = useMemo(() => {
    if (selectedBuiltin) return selectedBuiltin.supportedFormats;
    if (selectedCustom?.supportedFormats?.length) return selectedCustom.supportedFormats;
    return ['pdf', 'xlsx', 'csv'];
  }, [selectedBuiltin, selectedCustom]);

  useEffect(() => {
    if (!availableFormats.includes(format)) {
      setFormat(availableFormats[0] ?? 'pdf');
    }
  }, [availableFormats, format]);

  const generateBuiltinMut = useMutation({
    mutationFn: AiReportsApi.generateBuiltin,
    onSuccess: (run) => {
      toast.success(t('Report generated successfully.', 'تم توليد التقرير بنجاح.'));
      onGenerated(run);
      void AiReportsApi.downloadRun(run.id, run.fileName ?? undefined).catch(() => undefined);
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const generateTemplateMut = useMutation({
    mutationFn: AiReportsApi.generateFromTemplate,
    onSuccess: (run) => {
      toast.success(t('Report generated successfully.', 'تم توليد التقرير بنجاح.'));
      onGenerated(run);
      void AiReportsApi.downloadRun(run.id, run.fileName ?? undefined).catch(() => undefined);
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const generateChatMut = useMutation({
    mutationFn: AiReportsApi.generateFromChat,
    onSuccess: (run) => {
      toast.success(t('Custom report generated successfully.', 'تم توليد التقرير المخصص بنجاح.'));
      onGenerated(run);
      void AiReportsApi.downloadRun(run.id, run.fileName ?? undefined).catch(() => undefined);
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const sendChatMut = useMutation({
    mutationFn: AiReportsApi.sendChatMessage,
    onSuccess: ({ session }) => {
      setChatSession(session);
      setChatInput('');
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const saveFromChatMut = useMutation({
    mutationFn: AiReportsApi.saveTemplateFromChat,
    onSuccess: () => {
      toast.success(t('Report type saved to My Custom Reports.', 'تم حفظ نوع التقرير في تقاريري المخصصة.'));
      setSaveTplOpen(false);
      setSaveTplName('');
      setSaveTplDesc('');
      onTemplateSaved();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const handleGenerateTemplate = () => {
    if (!selectedKey) {
      toast.error(t('Select a report template first.', 'اختر قالب تقرير أولاً.'));
      return;
    }
    if (selectedBuiltin) {
      generateBuiltinMut.mutate({
        builtinKey: selectedBuiltin.key,
        outputFormat: format,
        companyId: companyId || undefined,
        warehouseId: warehouseId || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        language: isArabic ? 'ar' : 'en',
      });
    } else if (selectedCustom) {
      generateTemplateMut.mutate({
        templateId: selectedCustom.id,
        outputFormat: format,
        companyId: companyId || undefined,
        warehouseId: warehouseId || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        language: isArabic ? 'ar' : 'en',
      });
    }
  };

  const handleSendChat = () => {
    const trimmed = chatInput.trim();
    if (!trimmed || sendChatMut.isPending) return;
    sendChatMut.mutate({
      sessionId: chatSession?.id,
      message: trimmed,
      preferredFormat: chatFormat,
      language: isArabic ? 'ar' : 'en',
    });
  };

  const handleChatFormatChange = (next: ReportOutputFormat) => {
    setChatFormat(next);
    if (chatSession?.id) {
      void AiReportsApi.updateChatFormat(chatSession.id, next)
        .then((updated) => setChatSession(updated))
        .catch(() => undefined);
    }
  };

  const stopRecordingAndTranscribe = () => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    }
    setRecording(false);
  };

  const startVoiceRecording = async () => {
    setVoiceError(null);
    if (recording) {
      stopRecordingAndTranscribe();
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setVoiceError(
        t(
          'Microphone recording is not supported in this browser. You can still type your request.',
          'تسجيل الميكروفون غير مدعوم في هذا المتصفح. يمكنك كتابة طلبك مباشرة.',
        ),
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((tr) => tr.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size === 0) return;
        setTranscribing(true);
        try {
          const result = await AiReportsApi.transcribeAudio(blob, isArabic ? 'ar' : undefined);
          if (result.text) {
            setChatInput((prev) => (prev.trim() ? `${prev.trim()} ${result.text}` : result.text));
          } else {
            setVoiceError(t('No speech was detected. Please try again.', 'لم يتم التعرف على كلام. حاول مرة أخرى.'));
          }
        } catch (err) {
          setVoiceError(
            err instanceof Error
              ? err.message
              : t('Speech-to-Text failed. You can continue typing.', 'تعذر تحويل الصوت إلى نص. يمكنك المتابعة بالكتابة.'),
          );
        } finally {
          setTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      setVoiceError(
        t(
          'Microphone permission was denied or no microphone was found. You can still type your request.',
          'تم رفض إذن الميكروفون أو لم يتم العثور على ميكروفون. يمكنك المتابعة بالكتابة.',
        ),
      );
    }
  };

  const generating =
    generateBuiltinMut.isPending || generateTemplateMut.isPending || generateChatMut.isPending;

  const canShowWarehouseFilter =
    selectedBuiltin?.supportedFilters.includes('warehouseId') || Boolean(selectedCustom);

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={t('Generate Report', 'توليد تقرير')}
        widthClass="max-w-3xl"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-text-muted">
              {mode === 'custom'
                ? t(
                    'Chat freely to refine requirements. Data queries run ONLY when you click Generate.',
                    'تحدث بحرية لتحديد المتطلبات. لن يتم تنفيذ الاستعلام أو إنشاء الملف إلا عند الضغط على "توليد التقرير".',
                  )
                : t(
                    'Reports are generated from live read-only data via the secure Reporting API.',
                    'يتم توليد التقارير من البيانات الفعلية عبر واجهة التقارير الآمنة للقراءة فقط.',
                  )}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="ghost" onClick={onClose} disabled={generating}>
                {t('Close', 'إغلاق')}
              </Button>
              {mode === 'template' ? (
                <Button
                  variant="primary"
                  onClick={handleGenerateTemplate}
                  loading={generating}
                  disabled={!selectedKey || !providerConfigured}
                >
                  {t('Generate', 'توليد التقرير')}
                </Button>
              ) : (
                <>
                  {chatSession?.draftSpecJson?.querySpec ? (
                    <Button
                      variant="secondary"
                      disabled={generating}
                      onClick={() => {
                        setSaveTplName(chatSession.draftSpecJson?.title || '');
                        setSaveTplDesc(chatSession.draftSpecJson?.description || '');
                        setSaveTplOpen(true);
                      }}
                    >
                      {t('Save This Report Type', 'حفظ نوع التقرير')}
                    </Button>
                  ) : null}
                  <Button
                    variant="primary"
                    loading={generateChatMut.isPending}
                    disabled={!chatSession?.readyToGenerate || !providerConfigured}
                    onClick={() => {
                      if (!chatSession?.id) return;
                      generateChatMut.mutate({
                        sessionId: chatSession.id,
                        outputFormat: chatFormat,
                        title: chatSession.draftSpecJson?.title,
                        language: isArabic ? 'ar' : 'en',
                      });
                    }}
                  >
                    {t('Generate', 'توليد التقرير')}
                  </Button>
                </>
              )}
            </div>
          </div>
        }
      >
        <div className="space-y-4 p-4">
          {!providerConfigured ? (
            <Alert
              variant="warning"
              title={t('No active AI provider configured', 'لا يوجد مزود ذكاء اصطناعي مفعّل')}
              description={t(
                'Add and test at least one AI provider API key in Reports → API Keys before generating AI reports.',
                'أضف واختبر مفتاح API واحد على الأقل في قسم التقارير ← مفاتيح API قبل توليد التقارير.',
              )}
              compact
            />
          ) : null}

          {/* Mode switcher: Report Template vs Custom AI Chat */}
          <div className="inline-flex rounded-lg border border-border bg-surface-panel p-1">
            <button
              type="button"
              onClick={() => setMode('template')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                mode === 'template'
                  ? 'bg-surface-card text-brand-700 shadow-sm'
                  : 'text-text-muted hover:text-text-strong'
              }`}
            >
              {t('Report Template', 'قالب تقرير جاهز')}
            </button>
            <button
              type="button"
              onClick={() => setMode('custom')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                mode === 'custom'
                  ? 'bg-surface-card text-brand-700 shadow-sm'
                  : 'text-text-muted hover:text-text-strong'
              }`}
            >
              {t('Custom (AI Assistant)', 'مخصص (مساعد الذكاء الاصطناعي)')}
            </button>
          </div>

          {mode === 'template' ? (
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="ai-report-template-select"
                  className="mb-1 block text-xs font-medium text-text-body"
                >
                  {t('Select Report', 'اختر التقرير')}
                </label>
                <select
                  id="ai-report-template-select"
                  value={selectedKey}
                  onChange={(e) => setSelectedKey(e.target.value)}
                  className="w-full rounded-lg border border-border bg-surface-card px-3 py-2 text-sm text-text-strong focus:border-brand-600 focus:outline-none"
                >
                  <optgroup label={t('Built-in Reports', 'التقارير المدمجة')}>
                    {builtinReports.map((r) => (
                      <option key={r.key} value={`builtin:${r.key}`}>
                        {isArabic ? r.nameAr : r.name}
                      </option>
                    ))}
                  </optgroup>
                  {customTemplates.length > 0 ? (
                    <optgroup label={t('My Custom Reports', 'تقاريري المخصصة')}>
                      {customTemplates.map((tpl) => (
                        <option key={tpl.id} value={`custom:${tpl.id}`}>
                          {tpl.name}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                </select>
              </div>

              {selectedBuiltin || selectedCustom ? (
                <div className="rounded-lg border border-border-subtle bg-surface-panel p-3 text-xs text-text-body">
                  <div className="font-semibold text-text-strong">
                    {selectedBuiltin
                      ? isArabic
                        ? selectedBuiltin.nameAr
                        : selectedBuiltin.name
                      : selectedCustom?.name}
                  </div>
                  <p className="mt-1 text-text-muted">
                    {selectedBuiltin
                      ? isArabic
                        ? selectedBuiltin.descriptionAr
                        : selectedBuiltin.description
                      : selectedCustom?.description || selectedCustom?.instructions}
                  </p>
                </div>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-2">
                <TextField
                  label={t('Date From', 'من تاريخ')}
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                />
                <TextField
                  label={t('Date To', 'إلى تاريخ')}
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <SelectField
                  label={t('Client (optional)', 'العميل (اختياري)')}
                  name="genCompanyId"
                  value={companyId}
                  onChange={(e) => setCompanyId(e.target.value)}
                  options={[
                    { value: '', label: t('All clients', 'كل العملاء') },
                    ...(companiesQuery.data ?? []).map((c) => ({
                      value: c.id,
                      label: c.name,
                    })),
                  ]}
                />

                {canShowWarehouseFilter ? (
                  <SelectField
                    label={t('Warehouse (optional)', 'المستودع (اختياري)')}
                    name="genWarehouseId"
                    value={warehouseId}
                    onChange={(e) => setWarehouseId(e.target.value)}
                    options={[
                      { value: '', label: t('All warehouses', 'كل المستودعات') },
                      ...(warehousesQuery.data ?? []).map((w) => ({
                        value: w.id,
                        label: `${w.code} — ${w.name}`,
                      })),
                    ]}
                  />
                ) : null}

                <SelectField
                  label={t('Output Format', 'صيغة الملف')}
                  name="genFormat"
                  value={format}
                  onChange={(e) => setFormat(e.target.value as ReportOutputFormat)}
                  options={availableFormats.map((f) => ({
                    value: f,
                    label: f === 'xlsx' ? 'Excel (XLSX)' : f.toUpperCase(),
                  }))}
                />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Persistent Output Format bar for Custom Chat */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-panel px-3 py-2">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-medium text-text-body">
                    {t('Output format:', 'صيغة التقرير:')}
                  </span>
                  {(['pdf', 'xlsx', 'csv'] as ReportOutputFormat[]).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => handleChatFormatChange(fmt)}
                      className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold transition ${
                        chatFormat === fmt
                          ? 'border-brand-600 bg-brand-50 text-brand-700'
                          : 'border-border bg-surface-card text-text-muted hover:text-text-strong'
                      }`}
                    >
                      {fmt === 'xlsx' ? 'XLSX' : fmt.toUpperCase()}
                    </button>
                  ))}
                </div>
                {chatSession?.readyToGenerate ? (
                  <Badge tone="success" size="xs">
                    {t('Ready to generate', 'جاهز للتوليد')}
                  </Badge>
                ) : (
                  <Badge tone="neutral" size="xs">
                    {t('Designing report…', 'جاري تصميم التقرير…')}
                  </Badge>
                )}
              </div>

              {/* Chat transcript */}
              <div className="h-64 space-y-2.5 overflow-y-auto rounded-lg border border-border bg-surface-panel/50 p-3">
                {!chatSession || chatSession.messagesJson.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center text-center text-xs text-text-muted">
                    <i className="fa-solid fa-wand-magic-sparkles mb-2 text-xl text-brand-600" aria-hidden="true" />
                    <p className="font-medium text-text-strong">
                      {t('Describe the custom report you need', 'صف التقرير المخصص الذي تحتاجه')}
                    </p>
                    <p className="mt-1 max-w-md">
                      {t(
                        'Example: "Show outbound orders from last month grouped by client and city, comparing delivered, returned, and cancelled counts."',
                        'مثال: "أريد تقريراً لأوامر الصادر خلال الشهر الماضي مجمعة حسب العميل والمدينة مع مقارنة الطلبات المسلمة والمرتجعة والملغاة."',
                      )}
                    </p>
                  </div>
                ) : (
                  chatSession.messagesJson.map((msg, idx) => (
                    <div
                      key={idx}
                      className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-2 text-xs leading-relaxed ${
                          msg.role === 'user'
                            ? 'bg-brand-600 text-white'
                            : 'border border-border bg-surface-card text-text-strong'
                        }`}
                      >
                        {msg.content}
                      </div>
                    </div>
                  ))
                )}
                {sendChatMut.isPending ? (
                  <div className="text-xs italic text-text-muted">
                    {t('Assistant is analyzing your request…', 'المساعد يحلل طلبك…')}
                  </div>
                ) : null}
                <div ref={chatEndRef} />
              </div>

              {/* Draft specification summary card */}
              {chatSession?.draftSpecJson?.querySpec ? (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 px-3 py-2 text-xs dark:border-emerald-900 dark:bg-emerald-950/30">
                  <div className="font-semibold text-emerald-800 dark:text-emerald-300">
                    {t('Prepared Report Specification:', 'مواصفات التقرير الجاهزة:')} {chatSession.draftSpecJson.title}
                  </div>
                  <div className="mt-0.5 text-text-muted">
                    {t('Entity:', 'البيانات:')}{' '}
                    <span className="font-mono">
                      {String(chatSession.draftSpecJson.querySpec.entity ?? '')}
                    </span>{' '}
                    · {t('Format:', 'الصيغة:')} <span className="font-mono uppercase">{chatFormat}</span>
                  </div>
                </div>
              ) : null}

              {voiceError ? (
                <Alert variant="warning" title={t('Voice input', 'الإدخال الصوتي')} description={voiceError} compact />
              ) : null}

              {/* Chat input + Microphone STT button */}
              <div className="flex items-end gap-2">
                <button
                  type="button"
                  onClick={() => void startVoiceRecording()}
                  disabled={transcribing || sendChatMut.isPending}
                  title={
                    recording
                      ? t('Stop recording & transcribe', 'إيقاف التسجيل والتحويل لنص')
                      : t('Speak your report request (Speech-to-Text)', 'تحدث لطلب التقرير (تحويل الصوت إلى نص)')
                  }
                  aria-label={t('Voice input microphone', 'ميكروفون الإدخال الصوتي')}
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border transition ${
                    recording
                      ? 'animate-pulse border-red-500 bg-red-50 text-red-600'
                      : 'border-border bg-surface-card text-text-body hover:border-brand-600 hover:text-brand-700'
                  }`}
                >
                  <i
                    className={`fa-solid ${
                      transcribing
                        ? 'fa-spinner fa-spin'
                        : recording
                          ? 'fa-stop'
                          : 'fa-microphone'
                    }`}
                    aria-hidden="true"
                  />
                </button>
                <textarea
                  rows={2}
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSendChat();
                    }
                  }}
                  placeholder={
                    transcribing
                      ? t('Transcribing voice…', 'جاري تحويل الصوت إلى نص…')
                      : t(
                          'Describe or refine your custom report (press Enter to send)…',
                          'صف التقرير أو عدّل متطلباته (اضغط Enter للإرسال)…',
                        )
                  }
                  className="flex-1 rounded-lg border border-border bg-surface-card px-3 py-2 text-sm text-text-strong focus:border-brand-600 focus:outline-none"
                />
                <Button
                  variant="primary"
                  onClick={handleSendChat}
                  loading={sendChatMut.isPending}
                  disabled={!chatInput.trim() || !providerConfigured}
                >
                  {t('Send', 'إرسال')}
                </Button>
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* Save This Report Type modal */}
      <Modal
        open={saveTplOpen}
        onClose={() => setSaveTplOpen(false)}
        title={t('Save This Report Type', 'حفظ نوع التقرير')}
        widthClass="max-w-md"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setSaveTplOpen(false)}>
              {t('Cancel', 'إلغاء')}
            </Button>
            <Button
              variant="primary"
              loading={saveFromChatMut.isPending}
              onClick={() => {
                if (!chatSession?.id || !saveTplName.trim()) {
                  toast.error(t('Enter a template name.', 'أدخل اسم القالب.'));
                  return;
                }
                saveFromChatMut.mutate({
                  sessionId: chatSession.id,
                  name: saveTplName.trim(),
                  description: saveTplDesc.trim() || undefined,
                  preferredFormat: chatFormat,
                });
              }}
            >
              {t('Save template', 'حفظ القالب')}
            </Button>
          </div>
        }
      >
        <div className="space-y-3 p-4">
          <TextField
            label={t('Report Template Name', 'اسم قالب التقرير')}
            value={saveTplName}
            onChange={(e) => setSaveTplName(e.target.value)}
            placeholder={t('e.g. Monthly Client Delivery Performance', 'مثال: أداء التوصيل الشهري للعملاء')}
          />
          <TextField
            label={t('Description (optional)', 'وصف (اختياري)')}
            value={saveTplDesc}
            onChange={(e) => setSaveTplDesc(e.target.value)}
          />
        </div>
      </Modal>
    </>
  );
}

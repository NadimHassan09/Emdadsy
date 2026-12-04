import { useEffect, useMemo, useState } from 'react';

import { useToast } from '../ToastProvider';

import {
  type AiProviderCatalogItem,
  type AiProviderType,
  type SafeAiProviderView,
} from '../../api/ai-reports';
import { validateProviderForm } from '../../lib/m1-09-ai-reports-helpers';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { SelectField } from '../SelectField';
import { TextField } from '../TextField';

interface ProviderFormModalProps {
  open: boolean;
  onClose: () => void;
  catalog: AiProviderCatalogItem[];
  editing: SafeAiProviderView | null;
  saving: boolean;
  isArabic: boolean;
  onSubmit: (payload: {
    providerType: AiProviderType;
    displayName?: string;
    baseUrl?: string;
    model: string;
    apiKey?: string;
    enabled: boolean;
  }) => void;
}

export function ProviderFormModal({
  open,
  onClose,
  catalog,
  editing,
  saving,
  isArabic,
  onSubmit,
}: ProviderFormModalProps) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const toast = useToast();
  const isEdit = Boolean(editing);

  const [providerType, setProviderType] = useState<AiProviderType>('gemini');
  const [displayName, setDisplayName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [enabled, setEnabled] = useState(true);

  const selectedCatalog = useMemo(
    () => catalog.find((c) => c.providerType === providerType) ?? catalog[0],
    [catalog, providerType],
  );

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setProviderType(editing.providerType);
      setDisplayName(editing.displayName);
      setBaseUrl(editing.baseUrl ?? '');
      setModel(editing.model);
      setApiKey(''); // Never pre-populate saved secrets
      setEnabled(editing.enabled);
    } else {
      const def = catalog[0];
      setProviderType(def?.providerType ?? 'gemini');
      setDisplayName(def?.label ?? '');
      setBaseUrl(def?.defaultBaseUrl ?? '');
      setModel(def?.defaultModel ?? '');
      setApiKey('');
      setEnabled(true);
    }
  }, [open, editing, catalog]);

  const handleProviderChange = (nextType: AiProviderType) => {
    setProviderType(nextType);
    const item = catalog.find((c) => c.providerType === nextType);
    if (!item) return;
    setDisplayName(nextType === 'custom' ? '' : item.label);
    setBaseUrl(item.defaultBaseUrl);
    setModel(item.defaultModel);
  };

  const handleSave = () => {
    const err = validateProviderForm({
      catalogItem: selectedCatalog,
      isEdit,
      displayName,
      baseUrl,
      model,
      apiKey,
    });
    if (err) {
      toast.error(err);
      return;
    }

    onSubmit({
      providerType,
      displayName: displayName.trim() || undefined,
      baseUrl: selectedCatalog?.baseUrlEditable ? baseUrl.trim() || undefined : undefined,
      model: model.trim(),
      apiKey: apiKey.trim() || undefined,
      enabled,
    });
  };

  const showBaseUrl = Boolean(selectedCatalog?.baseUrlEditable || selectedCatalog?.baseUrlRequired);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        isEdit
          ? t('Edit AI Provider Configuration', 'تعديل إعدادات مزود الذكاء الاصطناعي')
          : t('Add New API Key', 'إضافة مفتاح API جديد')
      }
      widthClass="max-w-xl"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {t('Cancel', 'إلغاء')}
          </Button>
          <Button variant="primary" onClick={handleSave} loading={saving}>
            {isEdit ? t('Save changes', 'حفظ التعديلات') : t('Save API key', 'حفظ مفتاح API')}
          </Button>
        </div>
      }
    >
      <div className="space-y-4 p-4">
        <SelectField
          label={t('AI Provider', 'مزود الذكاء الاصطناعي')}
          name="aiProviderType"
          value={providerType}
          disabled={isEdit}
          onChange={(e) => handleProviderChange(e.target.value as AiProviderType)}
          options={catalog.map((c) => ({
            value: c.providerType,
            label: isArabic ? c.labelAr : c.label,
          }))}
        />

        {selectedCatalog ? (
          <div className="rounded-md border border-border-subtle bg-surface-panel px-3 py-2 text-xs text-text-muted">
            {isArabic ? selectedCatalog.protocolDescriptionAr : selectedCatalog.protocolDescription}
          </div>
        ) : null}

        <TextField
          label={t('Provider Display Name', 'اسم المزود للعرض')}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          placeholder={
            providerType === 'custom'
              ? t('e.g. Local vLLM / Ollama Server', 'مثال: خادم Ollama محلي')
              : selectedCatalog?.label
          }
        />

        {showBaseUrl ? (
          <TextField
            label={t('API Base URL (OpenAI-Compatible)', 'رابط API الأساسي (متوافق مع OpenAI)')}
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://api.example.com/v1"
          />
        ) : null}

        <div>
          <TextField
            label={t('Model Identifier', 'معرّف النموذج (Model)')}
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder={selectedCatalog?.defaultModel || 'e.g. gpt-4o-mini'}
          />
          {selectedCatalog && selectedCatalog.suggestedModels.length > 0 ? (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {selectedCatalog.suggestedModels.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setModel(m)}
                  className={`rounded border px-2 py-0.5 font-mono text-[11px] transition ${
                    model === m
                      ? 'border-brand-600 bg-brand-50 font-semibold text-brand-700'
                      : 'border-border bg-surface-card text-text-muted hover:text-text-strong'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div>
          <TextField
            label={
              isEdit
                ? t('Replace API Key (optional)', 'استبدال مفتاح API (اختياري)')
                : selectedCatalog?.apiKeyRequired
                  ? t('API Key', 'مفتاح API')
                  : t('API Key (optional for unauthenticated local servers)', 'مفتاح API (اختياري للخوادم المحلية)')
            }
            type="password"
            autoComplete="new-password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={
              isEdit
                ? t('Leave blank to preserve saved encrypted key', 'اتركه فارغاً للإبقاء على المفتاح المشفر الحالي')
                : 'sk-... / AIza... / gsk_...'
            }
          />
          <p className="mt-1 text-[11px] text-text-muted">
            {t(
              'Stored encrypted (AES-256-GCM) on the server. Full keys are never returned after saving.',
              'يُحفظ مشفراً (AES-256-GCM) على الخادم. لا يتم إرجاع المفتاح الكامل أبداً بعد الحفظ.',
            )}
          </p>
        </div>

        <label className="flex items-center gap-2 text-sm text-text-body">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="h-4 w-4 rounded border-border"
          />
          <span>{t('Enabled for AI report generation', 'مفعّل لتوليد التقارير بالذكاء الاصطناعي')}</span>
        </label>
      </div>
    </Modal>
  );
}

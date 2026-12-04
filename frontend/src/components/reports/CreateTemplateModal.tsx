import { useEffect, useMemo, useState } from 'react';

import { useToast } from '../ToastProvider';

import {
  type CustomReportTemplate,
  type ReportOutputFormat,
  type ReportingSchemaEntity,
} from '../../api/ai-reports';
import { Button } from '../Button';
import { Modal } from '../Modal';
import { SelectField } from '../SelectField';
import { TextField } from '../TextField';

interface CreateTemplateModalProps {
  open: boolean;
  onClose: () => void;
  schema: ReportingSchemaEntity[];
  editing: CustomReportTemplate | null;
  saving: boolean;
  isArabic: boolean;
  onSubmit: (payload: {
    name: string;
    description?: string;
    instructions: string;
    querySpec: Record<string, unknown>;
    preferredFormat: ReportOutputFormat;
    supportedFormats: ReportOutputFormat[];
  }) => void;
}

export function CreateTemplateModal({
  open,
  onClose,
  schema,
  editing,
  saving,
  isArabic,
  onSubmit,
}: CreateTemplateModalProps) {
  const t = (en: string, ar: string) => (isArabic ? ar : en);
  const toast = useToast();
  const isEdit = Boolean(editing);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [entity, setEntity] = useState('oms_orders');
  const [groupByField, setGroupByField] = useState('');
  const [aggFn, setAggFn] = useState<'count' | 'sum' | 'avg'>('count');
  const [aggField, setAggField] = useState('*');
  const [instructions, setInstructions] = useState('');
  const [preferredFormat, setPreferredFormat] = useState<ReportOutputFormat>('pdf');

  const selectedEntity = useMemo(
    () => schema.find((e) => e.entity === entity) ?? schema[0],
    [schema, entity],
  );

  const groupableFields = useMemo(
    () => (selectedEntity?.fields ?? []).filter((f) => f.groupable),
    [selectedEntity],
  );

  const numericFields = useMemo(
    () => (selectedEntity?.fields ?? []).filter((f) => f.aggregatable),
    [selectedEntity],
  );

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setName(editing.name);
      setDescription(editing.description ?? '');
      const spec = editing.querySpecJson as {
        entity?: string;
        groupBy?: string[];
        aggregations?: Array<{ fn?: string; field?: string }>;
      };
      setEntity(spec.entity || schema[0]?.entity || 'oms_orders');
      setGroupByField(spec.groupBy?.[0] ?? '');
      const firstAgg = spec.aggregations?.[0];
      if (firstAgg?.fn === 'sum' || firstAgg?.fn === 'avg' || firstAgg?.fn === 'count') {
        setAggFn(firstAgg.fn);
        setAggField(firstAgg.field || '*');
      } else {
        setAggFn('count');
        setAggField('*');
      }
      setInstructions(editing.instructions);
      setPreferredFormat(editing.preferredFormat || 'pdf');
    } else {
      setName('');
      setDescription('');
      const first = schema[0]?.entity || 'oms_orders';
      setEntity(first);
      setGroupByField('');
      setAggFn('count');
      setAggField('*');
      setInstructions('');
      setPreferredFormat('pdf');
    }
  }, [open, editing, schema]);

  const handleSave = () => {
    if (!name.trim() || name.trim().length < 2) {
      toast.error(t('Enter a report template name.', 'أدخل اسم قالب التقرير.'));
      return;
    }
    if (!instructions.trim() || instructions.trim().length < 5) {
      toast.error(
        t(
          'Enter AI instructions explaining what insights and structure you expect.',
          'أدخل تعليمات الذكاء الاصطناعي التي تشرح المطلوب في التقرير.',
        ),
      );
      return;
    }

    const effectiveAggField = aggFn === 'count' ? '*' : aggField;
    if (aggFn !== 'count' && (!effectiveAggField || effectiveAggField === '*')) {
      toast.error(
        t('Select a numeric field for sum/average aggregation.', 'اختر حقلاً رقمياً للجمع أو المتوسط.'),
      );
      return;
    }

    const aggAlias =
      aggFn === 'count' ? 'record_count' : `${aggFn}_${effectiveAggField.toLowerCase()}`;

    const querySpec: Record<string, unknown> = {
      entity: selectedEntity?.entity || entity,
      ...(groupByField
        ? {
            groupBy: [groupByField],
            aggregations: [{ fn: aggFn, field: effectiveAggField, as: aggAlias }],
            orderBy: [{ field: aggAlias, dir: 'desc' }],
          }
        : {}),
      limit: 100,
    };

    onSubmit({
      name: name.trim(),
      description: description.trim() || undefined,
      instructions: instructions.trim(),
      querySpec,
      preferredFormat,
      supportedFormats: ['pdf', 'xlsx', 'csv'],
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        isEdit
          ? t('Edit Report Template', 'تعديل قالب التقرير')
          : t('Create Report Template', 'إنشاء قالب تقرير جديد')
      }
      widthClass="max-w-2xl"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {t('Cancel', 'إلغاء')}
          </Button>
          <Button variant="primary" onClick={handleSave} loading={saving}>
            {isEdit ? t('Save template', 'حفظ التعديلات') : t('Create template', 'إنشاء القالب')}
          </Button>
        </div>
      }
    >
      <div className="space-y-4 p-4">
        <div className="rounded-md border border-border-subtle bg-surface-panel px-3 py-2 text-xs text-text-muted">
          {t(
            'Templates use the validated read-only Reporting API allowlist. No raw SQL is permitted and sensitive customer PII is excluded automatically.',
            'تستخدم القوالب واجهة التقارير للقراءة فقط مع قائمة الحقول المسموحة. لا يُسمح بأي استعلام SQL مباشر وتُستبعد البيانات الحساسة تلقائياً.',
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            label={t('Template Name', 'اسم القالب')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('e.g. Weekly COD Analysis', 'مثال: تحليل COD الأسبوعي')}
          />
          <SelectField
            label={t('Preferred Format', 'الصيغة المفضلة')}
            name="tplPreferredFormat"
            value={preferredFormat}
            onChange={(e) => setPreferredFormat(e.target.value as ReportOutputFormat)}
            options={[
              { value: 'pdf', label: 'PDF' },
              { value: 'xlsx', label: 'Excel (XLSX)' },
              { value: 'csv', label: 'CSV' },
            ]}
          />
        </div>

        <TextField
          label={t('Short Description (optional)', 'وصف مختصر (اختياري)')}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={t(
            'Summarize COD amounts by carrier and highlight unusual changes.',
            'تلخيص مبالغ الدفع عند الاستلام حسب شركة الشحن وإبراز التغيرات غير المعتادة.',
          )}
        />

        <div className="grid gap-3 sm:grid-cols-3">
          <SelectField
            label={t('Data Source (Entity)', 'مصدر البيانات')}
            name="tplEntity"
            value={entity}
            onChange={(e) => {
              setEntity(e.target.value);
              setGroupByField('');
              setAggFn('count');
              setAggField('*');
            }}
            options={schema.map((e) => ({ value: e.entity, label: e.label }))}
          />

          <SelectField
            label={t('Group By (optional)', 'تجميع حسب (اختياري)')}
            name="tplGroupBy"
            value={groupByField}
            onChange={(e) => setGroupByField(e.target.value)}
            options={[
              { value: '', label: t('Detailed rows (no grouping)', 'صفوف تفصيلية بدون تجميع') },
              ...groupableFields.map((f) => ({ value: f.key, label: f.label })),
            ]}
          />

          <SelectField
            label={t('Calculation', 'العملية الحسابية')}
            name="tplAggFn"
            value={aggFn}
            disabled={!groupByField}
            onChange={(e) => {
              const next = e.target.value as 'count' | 'sum' | 'avg';
              setAggFn(next);
              if (next === 'count') setAggField('*');
              else if (numericFields[0]) setAggField(numericFields[0].key);
            }}
            options={[
              { value: 'count', label: t('Count records', 'عدد السجلات') },
              ...(numericFields.length > 0
                ? [
                    { value: 'sum', label: t('Sum numeric field', 'مجموع حقل رقمي') },
                    { value: 'avg', label: t('Average numeric field', 'متوسط حقل رقمي') },
                  ]
                : []),
            ]}
          />
        </div>

        {groupByField && aggFn !== 'count' && numericFields.length > 0 ? (
          <SelectField
            label={t('Numeric Field', 'الحقل الرقمي')}
            name="tplAggField"
            value={aggField}
            onChange={(e) => setAggField(e.target.value)}
            options={numericFields.map((f) => ({ value: f.key, label: f.label }))}
          />
        ) : null}

        <div>
          <label className="mb-1 block text-xs font-medium text-text-body">
            {t('AI Analysis Instructions', 'تعليمات التحليل للذكاء الاصطناعي')}
          </label>
          <textarea
            rows={4}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder={t(
              'Describe what insights, comparisons, rankings, and structure you want in the generated report…',
              'اشرح الملاحظات والمقارنات والترتيب والبنية المطلوبة في التقرير…',
            )}
            className="w-full rounded-lg border border-border bg-surface-card px-3 py-2 text-sm text-text-strong focus:border-brand-600 focus:outline-none"
          />
        </div>
      </div>
    </Modal>
  );
}

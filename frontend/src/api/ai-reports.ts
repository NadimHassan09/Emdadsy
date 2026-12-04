import { api } from './client';

export type AiProviderType = 'gemini' | 'anthropic' | 'groq' | 'openai' | 'custom';
export type ReportOutputFormat = 'pdf' | 'xlsx' | 'csv';

export interface AiProviderCatalogItem {
  providerType: AiProviderType;
  label: string;
  labelAr: string;
  protocol: 'gemini' | 'anthropic' | 'openai_compatible';
  defaultBaseUrl: string;
  baseUrlEditable: boolean;
  baseUrlRequired: boolean;
  apiKeyRequired: boolean;
  defaultModel: string;
  suggestedModels: string[];
  supportsAudioTranscription: boolean;
  protocolDescription: string;
  protocolDescriptionAr: string;
}

export interface SafeAiProviderView {
  id: string;
  providerType: AiProviderType;
  displayName: string;
  protocol: string;
  baseUrl: string | null;
  model: string;
  apiKeyMasked: string | null;
  hasApiKey: boolean;
  priority: number;
  enabled: boolean;
  timeoutMs: number;
  lastTestAt: string | null;
  lastTestStatus: 'success' | 'failed' | null;
  lastTestError: string | null;
  discoveredModels: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AiProviderStatus {
  configured: boolean;
  activeCount: number;
  defaultProvider: string | null;
}

export interface BuiltinReportDefinition {
  key: string;
  name: string;
  nameAr: string;
  category: 'sales' | 'operations' | 'inventory' | 'finance' | 'shipping';
  description: string;
  descriptionAr: string;
  supportedFilters: Array<'dateRange' | 'companyId' | 'warehouseId'>;
  supportedFormats: ReportOutputFormat[];
  preferredChart: string;
}

export interface CustomReportTemplate {
  id: string;
  companyId: string | null;
  name: string;
  description: string | null;
  instructions: string;
  querySpecJson: Record<string, unknown>;
  defaultFiltersJson: Record<string, unknown> | null;
  supportedFormats: ReportOutputFormat[];
  preferredFormat: ReportOutputFormat;
  source: 'manual' | 'chat';
  createdAt: string;
  updatedAt: string;
}

export interface ReportingSchemaEntity {
  entity: string;
  label: string;
  description: string;
  defaultDateField: string | null;
  fields: Array<{
    key: string;
    label: string;
    type: 'string' | 'number' | 'date' | 'boolean' | 'uuid';
    filterable: boolean;
    groupable: boolean;
    aggregatable: boolean;
  }>;
}

export interface AiReportRunItem {
  id: string;
  companyId: string | null;
  requestedBy: string;
  requestedByName: string | null;
  sourceType: 'builtin' | 'template' | 'custom_chat';
  builtinKey: string | null;
  templateId: string | null;
  title: string;
  outputFormat: ReportOutputFormat;
  status: 'pending' | 'running' | 'completed' | 'failed';
  providerType: string | null;
  providerName: string | null;
  model: string | null;
  rowCount: number | null;
  summaryText: string | null;
  fileName: string | null;
  fileSize: number | null;
  mimeType: string | null;
  errorMessage: string | null;
  durationMs: number | null;
  createdAt: string;
  completedAt: string | null;
  expiresAt: string | null;
}

export interface ChatTurnMessage {
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export interface CustomReportDraftSpec {
  title: string;
  description: string;
  instructions: string;
  querySpec: Record<string, unknown> | null;
  preferredFormat: ReportOutputFormat;
  preferredChart: 'bar' | 'line' | 'pie' | 'none';
}

export interface AiReportChatSession {
  id: string;
  title: string | null;
  messagesJson: ChatTurnMessage[];
  draftSpecJson: CustomReportDraftSpec | null;
  preferredFormat: ReportOutputFormat;
  readyToGenerate: boolean;
  createdAt: string;
  updatedAt: string;
}

export const AiReportsApi = {
  // --- Providers (API Keys) ---
  providerStatus: () =>
    api.get<AiProviderStatus>('/reports/providers/status').then((r) => r.data),

  providerCatalog: () =>
    api.get<AiProviderCatalogItem[]>('/reports/providers/catalog').then((r) => r.data),

  listProviders: () =>
    api.get<SafeAiProviderView[]>('/reports/providers').then((r) => r.data),

  createProvider: (body: {
    providerType: AiProviderType;
    displayName?: string;
    baseUrl?: string;
    model: string;
    apiKey?: string;
    enabled?: boolean;
    timeoutMs?: number;
  }) => api.post<SafeAiProviderView>('/reports/providers', body).then((r) => r.data),

  updateProvider: (
    id: string,
    body: {
      displayName?: string;
      baseUrl?: string;
      model?: string;
      apiKey?: string;
      enabled?: boolean;
      timeoutMs?: number;
    },
  ) => api.patch<SafeAiProviderView>(`/reports/providers/${id}`, body).then((r) => r.data),

  deleteProvider: (id: string) =>
    api.delete<{ deleted: true }>(`/reports/providers/${id}`).then((r) => r.data),

  reorderProviders: (orderedIds: string[]) =>
    api
      .post<SafeAiProviderView[]>('/reports/providers/reorder', { orderedIds })
      .then((r) => r.data),

  testProvider: (id: string) =>
    api
      .post<{
        provider: SafeAiProviderView;
        result: { ok: boolean; latencyMs: number; message: string; discoveredModels?: string[] };
      }>(`/reports/providers/${id}/test`, {})
      .then((r) => r.data),

  // --- Schema & Templates ---
  schema: () => api.get<ReportingSchemaEntity[]>('/reports/schema').then((r) => r.data),

  listTemplates: () =>
    api
      .get<{ builtin: BuiltinReportDefinition[]; custom: CustomReportTemplate[] }>(
        '/reports/templates',
      )
      .then((r) => r.data),

  createTemplate: (body: {
    name: string;
    description?: string;
    instructions: string;
    querySpec: Record<string, unknown>;
    defaultFilters?: Record<string, unknown>;
    supportedFormats?: ReportOutputFormat[];
    preferredFormat?: ReportOutputFormat;
    companyId?: string;
  }) => api.post<CustomReportTemplate>('/reports/templates', body).then((r) => r.data),

  updateTemplate: (
    id: string,
    body: {
      name?: string;
      description?: string;
      instructions?: string;
      querySpec?: Record<string, unknown>;
      defaultFilters?: Record<string, unknown>;
      supportedFormats?: ReportOutputFormat[];
      preferredFormat?: ReportOutputFormat;
    },
  ) => api.patch<CustomReportTemplate>(`/reports/templates/${id}`, body).then((r) => r.data),

  saveTemplateFromChat: (body: {
    sessionId: string;
    name: string;
    description?: string;
    preferredFormat?: ReportOutputFormat;
  }) => api.post<CustomReportTemplate>('/reports/templates/from-chat', body).then((r) => r.data),

  deleteTemplate: (id: string) =>
    api.delete<{ deleted: true }>(`/reports/templates/${id}`).then((r) => r.data),

  // --- Generation & Runs History ---
  generateBuiltin: (body: {
    builtinKey: string;
    outputFormat: ReportOutputFormat;
    companyId?: string;
    warehouseId?: string;
    dateFrom?: string;
    dateTo?: string;
    language?: 'en' | 'ar';
  }) => api.post<AiReportRunItem>('/reports/generate/builtin', body).then((r) => r.data),

  generateFromTemplate: (body: {
    templateId: string;
    outputFormat: ReportOutputFormat;
    companyId?: string;
    warehouseId?: string;
    dateFrom?: string;
    dateTo?: string;
    language?: 'en' | 'ar';
  }) => api.post<AiReportRunItem>('/reports/generate/template', body).then((r) => r.data),

  generateFromChat: (body: {
    sessionId: string;
    outputFormat: ReportOutputFormat;
    title?: string;
    language?: 'en' | 'ar';
  }) => api.post<AiReportRunItem>('/reports/generate/chat', body).then((r) => r.data),

  listRuns: (limit = 50) =>
    api.get<AiReportRunItem[]>('/reports/runs', { params: { limit } }).then((r) => r.data),

  deleteRun: (id: string) =>
    api.delete<{ deleted: true }>(`/reports/runs/${id}`).then((r) => r.data),

  downloadRun: async (id: string, fallbackFileName?: string): Promise<void> => {
    const res = await api.get<Blob>(`/reports/runs/${id}/download`, {
      responseType: 'blob',
    });
    const disposition = String(res.headers['content-disposition'] ?? '');
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const fileName = match?.[1] || fallbackFileName || `report-${id.slice(0, 8)}`;
    const url = URL.createObjectURL(res.data);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }
  },

  // --- Custom Chat ---
  sendChatMessage: (body: {
    sessionId?: string;
    message: string;
    preferredFormat?: ReportOutputFormat;
    language?: 'en' | 'ar';
  }) =>
    api
      .post<{
        session: AiReportChatSession;
        provider: { name: string; type: string; model: string };
      }>('/reports/chat/message', body)
      .then((r) => r.data),

  updateChatFormat: (sessionId: string, preferredFormat: ReportOutputFormat) =>
    api
      .patch<AiReportChatSession>(`/reports/chat/${sessionId}/format`, { preferredFormat })
      .then((r) => r.data),

  // --- Lightweight Speech-to-Text ---
  sttStatus: () =>
    api
      .get<{
        mode: string;
        maxAudioBytes: number;
        hasExternalEndpoint: boolean;
        hasLocalWhisperTiny: boolean;
        targetMemoryMb: number;
      }>('/reports/stt/status')
      .then((r) => r.data),

  transcribeAudio: async (blob: Blob, language?: 'en' | 'ar') => {
    const form = new FormData();
    const ext = blob.type.includes('ogg')
      ? 'ogg'
      : blob.type.includes('wav')
        ? 'wav'
        : blob.type.includes('mp4')
          ? 'm4a'
          : 'webm';
    form.append('audio', blob, `voice-recording.${ext}`);
    if (language) form.append('language', language);
    const { data } = await api.post<{ text: string; engine: string; language?: string }>(
      '/reports/stt/transcribe',
      form,
      { headers: { 'Content-Type': 'multipart/form-data' } },
    );
    return data;
  },
};

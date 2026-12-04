export const AI_PROVIDER_TYPES = ['gemini', 'anthropic', 'groq', 'openai', 'custom'] as const;
export type AiProviderType = (typeof AI_PROVIDER_TYPES)[number];

export const AI_PROVIDER_PROTOCOLS = ['gemini', 'anthropic', 'openai_compatible'] as const;
export type AiProviderProtocol = (typeof AI_PROVIDER_PROTOCOLS)[number];

export interface AiProviderCatalogItem {
  providerType: AiProviderType;
  label: string;
  labelAr: string;
  protocol: AiProviderProtocol;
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

/**
 * Extensible provider catalog returned to the frontend so adding a new provider
 * does not require hardcoding provider rules in React components.
 */
export const AI_PROVIDER_CATALOG: readonly AiProviderCatalogItem[] = [
  {
    providerType: 'gemini',
    label: 'Google Gemini',
    labelAr: 'جوجل جيميني (Google Gemini)',
    protocol: 'gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    baseUrlEditable: false,
    baseUrlRequired: false,
    apiKeyRequired: true,
    defaultModel: 'gemini-2.5-flash',
    suggestedModels: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
    supportsAudioTranscription: true,
    protocolDescription: 'Google Gemini Generative Language REST API (v1beta).',
    protocolDescriptionAr: 'واجهة Google Gemini REST API (الإصدار v1beta).',
  },
  {
    providerType: 'groq',
    label: 'Groq',
    labelAr: 'جروك (Groq)',
    protocol: 'openai_compatible',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    baseUrlEditable: false,
    baseUrlRequired: false,
    apiKeyRequired: true,
    defaultModel: 'llama-3.3-70b-versatile',
    suggestedModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'mixtral-8x7b-32768'],
    supportsAudioTranscription: true,
    protocolDescription: 'Groq OpenAI-compatible inference API (also supports Whisper STT).',
    protocolDescriptionAr: 'واجهة Groq المتوافقة مع OpenAI (تدعم أيضاً تحويل الصوت إلى نص Whisper).',
  },
  {
    providerType: 'anthropic',
    label: 'Anthropic (Claude)',
    labelAr: 'أنثروبيك (Claude)',
    protocol: 'anthropic',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    baseUrlEditable: false,
    baseUrlRequired: false,
    apiKeyRequired: true,
    defaultModel: 'claude-3-5-sonnet-latest',
    suggestedModels: ['claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest', 'claude-3-7-sonnet-latest'],
    supportsAudioTranscription: false,
    protocolDescription: 'Anthropic Messages REST API.',
    protocolDescriptionAr: 'واجهة Anthropic Messages REST API.',
  },
  {
    providerType: 'openai',
    label: 'OpenAI',
    labelAr: 'أوبن إيه آي (OpenAI)',
    protocol: 'openai_compatible',
    defaultBaseUrl: 'https://api.openai.com/v1',
    baseUrlEditable: true,
    baseUrlRequired: false,
    apiKeyRequired: true,
    defaultModel: 'gpt-4o-mini',
    suggestedModels: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'],
    supportsAudioTranscription: true,
    protocolDescription: 'OpenAI Chat Completions & Audio Transcriptions REST API.',
    protocolDescriptionAr: 'واجهة OpenAI Chat Completions وتحويل الصوت إلى نص.',
  },
  {
    providerType: 'custom',
    label: 'Custom (OpenAI-Compatible)',
    labelAr: 'مزود مخصص (متوافق مع OpenAI)',
    protocol: 'openai_compatible',
    defaultBaseUrl: '',
    baseUrlEditable: true,
    baseUrlRequired: true,
    apiKeyRequired: false,
    defaultModel: '',
    suggestedModels: [],
    supportsAudioTranscription: true,
    protocolDescription:
      'Supports any OpenAI-compatible HTTP endpoint exposing POST /chat/completions (and optionally GET /models and POST /audio/transcriptions), such as vLLM, Ollama (/v1), OpenRouter, Together, or LiteLLM.',
    protocolDescriptionAr:
      'يدعم أي نقطة نهاية متوافقة مع بروتوكول OpenAI توفر POST /chat/completions (واختيارياً GET /models و POST /audio/transcriptions) مثل Ollama (/v1) أو vLLM أو OpenRouter أو LiteLLM.',
  },
] as const;

export function getProviderCatalogItem(providerType: string): AiProviderCatalogItem | undefined {
  return AI_PROVIDER_CATALOG.find((item) => item.providerType === providerType);
}

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AiCompletionRequest {
  systemPrompt?: string;
  messages: AiChatMessage[];
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
}

export interface AiCompletionResponse {
  content: string;
  model: string;
  providerId: string;
  providerType: AiProviderType;
  providerName: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

export interface AiConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  discoveredModels?: string[];
}

export interface ResolvedAiProviderRuntime {
  id: string;
  providerType: AiProviderType;
  displayName: string;
  protocol: AiProviderProtocol;
  baseUrl: string;
  model: string;
  apiKey: string | null;
  timeoutMs: number;
}

export interface AiAudioTranscriptionInput {
  buffer: Buffer;
  mimeType: string;
  fileName: string;
  language?: string;
}

export interface AiProviderAdapter {
  complete(
    runtime: ResolvedAiProviderRuntime,
    request: AiCompletionRequest,
  ): Promise<{ content: string; usage?: AiCompletionResponse['usage'] }>;
  testConnection(runtime: ResolvedAiProviderRuntime): Promise<AiConnectionTestResult>;
  transcribeAudio?(
    runtime: ResolvedAiProviderRuntime,
    input: AiAudioTranscriptionInput,
  ): Promise<{ text: string; language?: string }>;
}

/**
 * Masks an API key so only a short safe prefix/suffix is ever visible.
 * Never returns the complete secret.
 */
export function maskApiKey(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 8) {
    return `${'•'.repeat(Math.max(4, trimmed.length - 2))}${trimmed.slice(-2)}`;
  }
  return `${trimmed.slice(0, 4)}••••••••${trimmed.slice(-4)}`;
}

/**
 * Validates provider base URL to prevent malformed URLs and cloud metadata SSRF.
 */
export function validateProviderBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('API base URL must be a valid http:// or https:// URL.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('API base URL must use http:// or https://.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === '169.254.169.254' ||
    host === 'metadata.google.internal' ||
    host === '0.0.0.0' ||
    host === '[::]'
  ) {
    throw new Error('API base URL host is not permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('API base URL must not embed credentials.');
  }
  return trimmed;
}

/**
 * Scrubs any accidental secret/token pattern from provider error messages before logging or returning.
 */
export function sanitizeProviderError(err: unknown, secrets: Array<string | null | undefined> = []): string {
  let msg = err instanceof Error ? err.message : String(err ?? 'Unknown provider error');
  for (const s of secrets) {
    if (s && s.length >= 6) {
      msg = msg.split(s).join('[REDACTED]');
    }
  }
  msg = msg
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [REDACTED]')
    .replace(/sk-[A-Za-z0-9_\-]{8,}/g, '[REDACTED]')
    .replace(/gsk_[A-Za-z0-9_\-]{8,}/g, '[REDACTED]')
    .replace(/AIza[0-9A-Za-z_\-]{12,}/g, '[REDACTED]');
  return msg.slice(0, 400);
}

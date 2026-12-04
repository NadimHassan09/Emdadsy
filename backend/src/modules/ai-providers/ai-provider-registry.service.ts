import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { AiProviderConfig } from '@prisma/client';

import { PrismaService } from '../../common/prisma/prisma.service';
import { AiProviderSecretService } from './ai-provider-secret.service';
import {
  AiAudioTranscriptionInput,
  AiCompletionRequest,
  AiCompletionResponse,
  AiConnectionTestResult,
  AiProviderAdapter,
  AiProviderProtocol,
  AiProviderType,
  ResolvedAiProviderRuntime,
  getProviderCatalogItem,
  sanitizeProviderError,
} from './ai-providers.types';
import { AnthropicAdapter } from './adapters/anthropic.adapter';
import { GeminiAdapter } from './adapters/gemini.adapter';
import { OpenAiCompatibleAdapter } from './adapters/openai-compatible.adapter';

const MAX_FALLBACK_ATTEMPTS = 3;

@Injectable()
export class AiProviderRegistryService {
  private readonly logger = new Logger(AiProviderRegistryService.name);
  private readonly adapters: Record<AiProviderProtocol, AiProviderAdapter>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: AiProviderSecretService,
    private readonly openAiCompatible: OpenAiCompatibleAdapter,
    private readonly gemini: GeminiAdapter,
    private readonly anthropic: AnthropicAdapter,
  ) {
    this.adapters = {
      openai_compatible: this.openAiCompatible,
      gemini: this.gemini,
      anthropic: this.anthropic,
    };
  }

  getAdapter(protocol: AiProviderProtocol): AiProviderAdapter {
    const adapter = this.adapters[protocol];
    if (!adapter) {
      throw new Error(`Unsupported AI provider protocol: ${protocol}`);
    }
    return adapter;
  }

  toRuntime(row: AiProviderConfig): ResolvedAiProviderRuntime {
    const catalog = getProviderCatalogItem(row.providerType);
    const protocol = (row.protocol || catalog?.protocol || 'openai_compatible') as AiProviderProtocol;
    const baseUrl = (row.baseUrl?.trim() || catalog?.defaultBaseUrl || '').replace(/\/+$/, '');
    const apiKey = row.encryptedApiKey ? this.secrets.decrypt(row.encryptedApiKey) : null;
    return {
      id: row.id,
      providerType: row.providerType as AiProviderType,
      displayName: row.displayName,
      protocol,
      baseUrl,
      model: row.model,
      apiKey,
      timeoutMs: row.timeoutMs || 45_000,
    };
  }

  async testRuntime(runtime: ResolvedAiProviderRuntime): Promise<AiConnectionTestResult> {
    const adapter = this.getAdapter(runtime.protocol);
    return adapter.testConnection(runtime);
  }

  /**
   * Executes a completion across enabled providers in persisted priority order (1, 2, 3...),
   * falling back safely when a provider is unavailable or errors out (bounded by MAX_FALLBACK_ATTEMPTS).
   */
  async completeWithFallback(
    request: AiCompletionRequest,
    preferredProviderId?: string,
  ): Promise<AiCompletionResponse> {
    const configs = await this.prisma.aiProviderConfig.findMany({
      where: { enabled: true },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });

    if (configs.length === 0) {
      throw new ServiceUnavailableException(
        'No active AI provider is configured. Please add and test an API key in Reports → API Keys before generating AI reports.',
      );
    }

    const ordered = preferredProviderId
      ? [
          ...configs.filter((c) => c.id === preferredProviderId),
          ...configs.filter((c) => c.id !== preferredProviderId),
        ]
      : configs;

    const candidates = ordered.slice(0, MAX_FALLBACK_ATTEMPTS);
    const failures: string[] = [];

    for (const cfg of candidates) {
      let runtime: ResolvedAiProviderRuntime;
      try {
        runtime = this.toRuntime(cfg);
      } catch (err) {
        const msg = sanitizeProviderError(err);
        this.logger.warn(`Failed to initialize AI provider "${cfg.displayName}": ${msg}`);
        failures.push(`${cfg.displayName}: ${msg}`);
        continue;
      }

      const adapter = this.getAdapter(runtime.protocol);
      try {
        const result = await adapter.complete(runtime, request);
        return {
          content: result.content,
          model: runtime.model,
          providerId: runtime.id,
          providerType: runtime.providerType,
          providerName: runtime.displayName,
          usage: result.usage,
        };
      } catch (err) {
        const safeErr = sanitizeProviderError(err, [runtime.apiKey]);
        this.logger.warn(
          `AI provider "${runtime.displayName}" (${runtime.providerType}) failed; attempting next priority provider if available: ${safeErr}`,
        );
        failures.push(`${runtime.displayName}: ${safeErr}`);
      }
    }

    throw new ServiceUnavailableException(
      `All configured AI providers failed (${failures.join(' | ')}). Check your provider credentials and connection status in Reports → API Keys.`,
    );
  }

  /**
   * Attempts speech-to-text transcription using the highest-priority enabled provider
   * that supports audio transcription (Groq Whisper, OpenAI Whisper, Gemini, or Custom).
   */
  async transcribeWithProviderFallback(
    input: AiAudioTranscriptionInput,
  ): Promise<{ text: string; language?: string; providerName: string } | null> {
    const configs = await this.prisma.aiProviderConfig.findMany({
      where: { enabled: true },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });

    for (const cfg of configs.slice(0, MAX_FALLBACK_ATTEMPTS)) {
      const catalog = getProviderCatalogItem(cfg.providerType);
      if (catalog && !catalog.supportsAudioTranscription) continue;

      let runtime: ResolvedAiProviderRuntime;
      try {
        runtime = this.toRuntime(cfg);
      } catch {
        continue;
      }
      const adapter = this.getAdapter(runtime.protocol);
      if (!adapter.transcribeAudio) continue;

      try {
        const res = await adapter.transcribeAudio(runtime, input);
        if (res.text) {
          return { text: res.text, language: res.language, providerName: runtime.displayName };
        }
      } catch (err) {
        this.logger.warn(
          `Provider STT fallback failed on "${runtime.displayName}": ${sanitizeProviderError(err, [runtime.apiKey])}`,
        );
      }
    }
    return null;
  }
}

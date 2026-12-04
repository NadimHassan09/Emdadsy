import { Injectable } from '@nestjs/common';

import {
  AiCompletionRequest,
  AiCompletionResponse,
  AiConnectionTestResult,
  AiProviderAdapter,
  ResolvedAiProviderRuntime,
  sanitizeProviderError,
} from '../ai-providers.types';

const ANTHROPIC_VERSION = '2023-06-01';

@Injectable()
export class AnthropicAdapter implements AiProviderAdapter {
  async complete(
    runtime: ResolvedAiProviderRuntime,
    request: AiCompletionRequest,
  ): Promise<{ content: string; usage?: AiCompletionResponse['usage'] }> {
    if (!runtime.apiKey) {
      throw new Error('Anthropic requires an API key.');
    }

    const systemParts = [
      ...(request.systemPrompt ? [request.systemPrompt] : []),
      ...request.messages.filter((m) => m.role === 'system').map((m) => m.content),
    ];
    const messages = request.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role, content: m.content }));

    const body: Record<string, unknown> = {
      model: runtime.model,
      max_tokens: request.maxTokens ?? 2048,
      temperature: request.temperature ?? 0.2,
      messages,
    };
    if (systemParts.length > 0) {
      body.system = systemParts.join('\n\n');
    }

    const res = await fetch(`${runtime.baseUrl}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': runtime.apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(runtime.timeoutMs),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(
        sanitizeProviderError(
          `HTTP ${res.status} from ${runtime.displayName}: ${errText.slice(0, 220)}`,
          [runtime.apiKey],
        ),
      );
    }

    const data = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const content = data.content
      ?.filter((c) => c.type === 'text')
      .map((c) => c.text ?? '')
      .join('')
      .trim();

    if (!content) {
      throw new Error(`Empty completion returned by ${runtime.displayName}.`);
    }

    return {
      content,
      usage: data.usage
        ? {
            promptTokens: data.usage.input_tokens,
            completionTokens: data.usage.output_tokens,
            totalTokens: (data.usage.input_tokens ?? 0) + (data.usage.output_tokens ?? 0),
          }
        : undefined,
    };
  }

  async testConnection(runtime: ResolvedAiProviderRuntime): Promise<AiConnectionTestResult> {
    const started = Date.now();
    if (!runtime.apiKey) {
      return { ok: false, latencyMs: 0, message: 'Anthropic requires an API key.' };
    }

    let discoveredModels: string[] | undefined;
    try {
      const modelsRes = await fetch(`${runtime.baseUrl}/models`, {
        method: 'GET',
        headers: {
          'x-api-key': runtime.apiKey,
          'anthropic-version': ANTHROPIC_VERSION,
        },
        signal: AbortSignal.timeout(Math.min(runtime.timeoutMs, 15_000)),
      });
      if (modelsRes.ok) {
        const modelsJson = (await modelsRes.json()) as { data?: Array<{ id?: string }> };
        if (Array.isArray(modelsJson.data)) {
          discoveredModels = modelsJson.data
            .map((m) => m.id)
            .filter((id): id is string => typeof id === 'string' && id.length > 0)
            .slice(0, 30);
        }
      }
    } catch {
      // Optional discovery.
    }

    try {
      await this.complete(
        { ...runtime, timeoutMs: Math.min(runtime.timeoutMs, 20_000) },
        {
          messages: [{ role: 'user', content: 'Reply with OK.' }],
          maxTokens: 8,
          temperature: 0,
        },
      );
      return {
        ok: true,
        latencyMs: Date.now() - started,
        message: `Connected successfully to ${runtime.displayName} (${runtime.model}).`,
        discoveredModels,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        message: sanitizeProviderError(err, [runtime.apiKey]),
        discoveredModels,
      };
    }
  }
}

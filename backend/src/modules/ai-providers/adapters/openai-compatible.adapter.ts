import { Injectable } from '@nestjs/common';

import {
  AiAudioTranscriptionInput,
  AiCompletionRequest,
  AiCompletionResponse,
  AiConnectionTestResult,
  AiProviderAdapter,
  ResolvedAiProviderRuntime,
  sanitizeProviderError,
} from '../ai-providers.types';

const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

/**
 * Some reasoning models (e.g. Groq openai/gpt-oss-120b) sometimes call one of their built-in tools
 * even though we send no tools; the provider then rejects the whole reply with HTTP 400
 * ("Tool choice is none, but model called a tool" / tool_use_failed).
 */
const UNREQUESTED_TOOL_CALL = /tool choice is none|called a tool|tool_use_failed/i;

export const NO_TOOLS_INSTRUCTION =
  'You have no tools or functions. Never call a tool or function. Answer directly in text.';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

@Injectable()
export class OpenAiCompatibleAdapter implements AiProviderAdapter {
  async complete(
    runtime: ResolvedAiProviderRuntime,
    request: AiCompletionRequest,
  ): Promise<{ content: string; usage?: AiCompletionResponse['usage'] }> {
    const messages = [
      ...(request.systemPrompt ? [{ role: 'system', content: request.systemPrompt }] : []),
      ...request.messages,
    ];

    const requestedMaxTokens = request.maxTokens ?? 2048;
    const body: Record<string, unknown> = {
      model: runtime.model,
      messages,
      temperature: request.temperature ?? 0.2,
      // Give reasoning models (e.g. Groq gpt-oss-120b) enough headroom for both
      // chain-of-thought reasoning tokens and the final JSON payload.
      max_tokens: request.jsonMode ? Math.max(requestedMaxTokens, 3500) : requestedMaxTokens,
    };
    if (request.jsonMode) {
      body.response_format = { type: 'json_object' };
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (runtime.apiKey) {
      headers.Authorization = `Bearer ${runtime.apiKey}`;
    }

    let lastErr: Error | null = null;
    let relaxedJsonFallbackUsed = false;
    let noToolsRetryUsed = false;
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const res = await fetch(`${runtime.baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(runtime.timeoutMs),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        // Some OpenAI-compatible reasoning models (e.g. Groq openai/gpt-oss-120b)
        // reject strict `response_format: json_object` with `json_validate_failed`
        // when reasoning tokens consume the budget. Retry once without strict mode
        // and a larger token budget; downstream JSON extraction handles it safely.
        if (
          res.status === 400 &&
          body.response_format &&
          !relaxedJsonFallbackUsed &&
          /json_validate_failed|response_format/i.test(errText)
        ) {
          relaxedJsonFallbackUsed = true;
          delete body.response_format;
          body.max_tokens = Math.max(Number(body.max_tokens) || 4096, 4096);
          continue;
        }
        // Retry once with an explicit "no tools" instruction when the model called a tool by itself.
        if (res.status === 400 && !noToolsRetryUsed && UNREQUESTED_TOOL_CALL.test(errText)) {
          noToolsRetryUsed = true;
          body.messages = [...messages, { role: 'system', content: NO_TOOLS_INSTRUCTION }];
          continue;
        }
        lastErr = new Error(
          sanitizeProviderError(
            `HTTP ${res.status} from ${runtime.displayName}: ${errText.slice(0, 220)}`,
            [runtime.apiKey],
          ),
        );
        if (RETRYABLE_STATUSES.has(res.status) && attempt < maxAttempts) {
          await delay(attempt * 900);
          continue;
        }
        throw lastErr;
      }

      const data = (await res.json()) as {
        choices?: Array<{
          message?: {
            content?: string | null;
            reasoning?: string | null;
            reasoning_content?: string | null;
          };
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      const msg = data.choices?.[0]?.message;
      const content =
        msg?.content?.trim() ||
        msg?.reasoning?.trim() ||
        msg?.reasoning_content?.trim() ||
        '';
      if (!content) {
        throw new Error(`Empty completion returned by ${runtime.displayName}.`);
      }
      return {
        content,
        usage: data.usage
          ? {
              promptTokens: data.usage.prompt_tokens,
              completionTokens: data.usage.completion_tokens,
              totalTokens: data.usage.total_tokens,
            }
          : undefined,
      };
    }

    throw lastErr ?? new Error(`Request failed for ${runtime.displayName}.`);
  }

  async testConnection(runtime: ResolvedAiProviderRuntime): Promise<AiConnectionTestResult> {
    const started = Date.now();
    const headers: Record<string, string> = {};
    if (runtime.apiKey) {
      headers.Authorization = `Bearer ${runtime.apiKey}`;
    }

    let discoveredModels: string[] | undefined;
    try {
      const modelsRes = await fetch(`${runtime.baseUrl}/models`, {
        method: 'GET',
        headers,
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
      // Model discovery is optional; proceed with actual completion test.
    }

    try {
      await this.complete(
        { ...runtime, timeoutMs: Math.min(runtime.timeoutMs, 25_000) },
        {
          messages: [{ role: 'user', content: 'Reply with OK.' }],
          maxTokens: 128,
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

  async transcribeAudio(
    runtime: ResolvedAiProviderRuntime,
    input: AiAudioTranscriptionInput,
  ): Promise<{ text: string; language?: string }> {
    const form = new FormData();
    const bytes = new Uint8Array(input.buffer);
    const blob = new Blob([bytes], { type: input.mimeType || 'audio/webm' });
    form.append('file', blob, input.fileName || 'recording.webm');
    const sttModel =
      runtime.providerType === 'groq' ? 'whisper-large-v3-turbo' : 'whisper-1';
    form.append('model', sttModel);
    if (input.language) {
      form.append('language', input.language);
    }

    const headers: Record<string, string> = {};
    if (runtime.apiKey) {
      headers.Authorization = `Bearer ${runtime.apiKey}`;
    }

    const res = await fetch(`${runtime.baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers,
      body: form,
      signal: AbortSignal.timeout(Math.min(runtime.timeoutMs, 30_000)),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(
        sanitizeProviderError(
          `STT HTTP ${res.status} from ${runtime.displayName}: ${errText.slice(0, 200)}`,
          [runtime.apiKey],
        ),
      );
    }
    const json = (await res.json()) as { text?: string; language?: string };
    return { text: (json.text ?? '').trim(), language: json.language };
  }
}

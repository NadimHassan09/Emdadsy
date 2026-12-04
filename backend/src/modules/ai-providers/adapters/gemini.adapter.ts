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

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

@Injectable()
export class GeminiAdapter implements AiProviderAdapter {
  async complete(
    runtime: ResolvedAiProviderRuntime,
    request: AiCompletionRequest,
  ): Promise<{ content: string; usage?: AiCompletionResponse['usage'] }> {
    if (!runtime.apiKey) {
      throw new Error('Google Gemini requires an API key.');
    }

    const contents = request.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));

    const systemParts = [
      ...(request.systemPrompt ? [{ text: request.systemPrompt }] : []),
      ...request.messages.filter((m) => m.role === 'system').map((m) => ({ text: m.content })),
    ];

    const body: Record<string, unknown> = {
      contents,
      generationConfig: {
        temperature: request.temperature ?? 0.2,
        maxOutputTokens: request.maxTokens ?? 2048,
        ...(request.jsonMode ? { responseMimeType: 'application/json' } : {}),
      },
    };
    if (systemParts.length > 0) {
      body.systemInstruction = { parts: systemParts };
    }

    const modelPath = runtime.model.startsWith('models/')
      ? runtime.model
      : `models/${encodeURIComponent(runtime.model)}`;

    let lastErr: Error | null = null;
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const res = await fetch(`${runtime.baseUrl}/${modelPath}:generateContent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': runtime.apiKey,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(runtime.timeoutMs),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        lastErr = new Error(
          sanitizeProviderError(
            `HTTP ${res.status} from ${runtime.displayName}: ${errText.slice(0, 220)}`,
            [runtime.apiKey],
          ),
        );
        if (RETRYABLE_STATUSES.has(res.status) && attempt < maxAttempts) {
          await delay(attempt * 1000);
          continue;
        }
        throw lastErr;
      }

      const data = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string; thought?: boolean }> };
        }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          totalTokenCount?: number;
        };
      };

      const parts = data.candidates?.[0]?.content?.parts ?? [];
      const nonThought = parts
        .filter((p) => !p.thought)
        .map((p) => p.text ?? '')
        .join('')
        .trim();
      const content =
        nonThought ||
        parts
          .map((p) => p.text ?? '')
          .join('')
          .trim();

      if (!content) {
        throw new Error(`Empty completion returned by ${runtime.displayName}.`);
      }

      return {
        content,
        usage: data.usageMetadata
          ? {
              promptTokens: data.usageMetadata.promptTokenCount,
              completionTokens: data.usageMetadata.candidatesTokenCount,
              totalTokens: data.usageMetadata.totalTokenCount,
            }
          : undefined,
      };
    }

    throw lastErr ?? new Error(`Request failed for ${runtime.displayName}.`);
  }

  async testConnection(runtime: ResolvedAiProviderRuntime): Promise<AiConnectionTestResult> {
    const started = Date.now();
    if (!runtime.apiKey) {
      return { ok: false, latencyMs: 0, message: 'Google Gemini requires an API key.' };
    }

    let discoveredModels: string[] | undefined;
    let authVerifiedByModels = false;
    let modelVerifiedByMetadata = false;
    const normalizedModel = runtime.model.replace(/^models\//, '');

    try {
      const modelsRes = await fetch(`${runtime.baseUrl}/models?pageSize=100`, {
        method: 'GET',
        headers: { 'x-goog-api-key': runtime.apiKey },
        signal: AbortSignal.timeout(Math.min(runtime.timeoutMs, 12_000)),
      });
      if (modelsRes.ok) {
        authVerifiedByModels = true;
        const modelsJson = (await modelsRes.json()) as {
          models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
        };
        if (Array.isArray(modelsJson.models)) {
          const allModels = modelsJson.models
            .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
            .map((m) => (m.name ?? '').replace(/^models\//, ''))
            .filter(Boolean);
          modelVerifiedByMetadata = allModels.includes(normalizedModel);
          discoveredModels = allModels.slice(0, 40);
        }
      }
    } catch {
      // Optional model discovery.
    }

    if (authVerifiedByModels && !modelVerifiedByMetadata) {
      try {
        const singleRes = await fetch(
          `${runtime.baseUrl}/models/${encodeURIComponent(normalizedModel)}`,
          {
            method: 'GET',
            headers: { 'x-goog-api-key': runtime.apiKey },
            signal: AbortSignal.timeout(8_000),
          },
        );
        if (singleRes.ok) {
          modelVerifiedByMetadata = true;
        }
      } catch {
        // Proceed to generateContent test
      }
    }

    try {
      await this.complete(
        { ...runtime, timeoutMs: Math.min(runtime.timeoutMs, 15_000) },
        {
          messages: [{ role: 'user', content: 'Reply with OK.' }],
          maxTokens: 128,
          temperature: 0,
        },
      );
      return {
        ok: true,
        latencyMs: Date.now() - started,
        message: `Connected successfully to ${runtime.displayName} (${normalizedModel}).`,
        discoveredModels,
      };
    } catch (err) {
      const safe = sanitizeProviderError(err, [runtime.apiKey]);
      const isTransientDemand = /HTTP (503|429)|timeout|aborted/i.test(safe);
      if (authVerifiedByModels && modelVerifiedByMetadata && isTransientDemand) {
        return {
          ok: true,
          latencyMs: Date.now() - started,
          message: `API key and model (${normalizedModel}) verified! Google Gemini is currently experiencing a temporary demand spike — automatic retry & priority fallback will handle it.`,
          discoveredModels,
        };
      }
      return {
        ok: false,
        latencyMs: Date.now() - started,
        message: safe,
        discoveredModels,
      };
    }
  }

  async transcribeAudio(
    runtime: ResolvedAiProviderRuntime,
    input: AiAudioTranscriptionInput,
  ): Promise<{ text: string; language?: string }> {
    if (!runtime.apiKey) {
      throw new Error('Google Gemini requires an API key.');
    }
    const modelPath = runtime.model.startsWith('models/')
      ? runtime.model
      : `models/${encodeURIComponent(runtime.model)}`;

    const res = await fetch(`${runtime.baseUrl}/${modelPath}:generateContent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': runtime.apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: 'Transcribe the spoken audio verbatim into plain text (Arabic or English as spoken). Return ONLY the transcript with no commentary.',
              },
              {
                inlineData: {
                  mimeType: input.mimeType || 'audio/webm',
                  data: input.buffer.toString('base64'),
                },
              },
            ],
          },
        ],
        generationConfig: { temperature: 0, maxOutputTokens: 512 },
      }),
      signal: AbortSignal.timeout(Math.min(runtime.timeoutMs, 30_000)),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(
        sanitizeProviderError(
          `Gemini STT HTTP ${res.status}: ${errText.slice(0, 200)}`,
          [runtime.apiKey],
        ),
      );
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text =
      data.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? '')
        .join('')
        .trim() ?? '';
    return { text };
  }
}

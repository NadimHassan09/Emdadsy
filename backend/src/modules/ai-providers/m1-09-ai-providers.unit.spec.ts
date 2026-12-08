import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { EncryptionService } from '../../common/crypto/encryption.service';
import { GeminiAdapter } from './adapters/gemini.adapter';
import { NO_TOOLS_INSTRUCTION, OpenAiCompatibleAdapter } from './adapters/openai-compatible.adapter';
import { AiProviderRegistryService } from './ai-provider-registry.service';
import { AiProviderSecretService } from './ai-provider-secret.service';
import {
  maskApiKey,
  sanitizeProviderError,
  validateProviderBaseUrl,
} from './ai-providers.types';

function makeConfig(map: Record<string, string | undefined>): ConfigService {
  return {
    get: (key: string) => map[key],
  } as unknown as ConfigService;
}

describe('M1-09 AI Providers — Encryption, Validation & Priority Fallback', () => {
  it('masks API keys safely without exposing full secrets', () => {
    expect(maskApiKey('AIzaSyA1234567890wxyz')).toBe('AIza••••••••wxyz');
    expect(maskApiKey('short1')).toBe('••••t1');
    expect(maskApiKey('')).toBeNull();
    expect(maskApiKey(null)).toBeNull();
  });

  it('encrypts and decrypts API keys with AES-256-GCM using explicit key and blocks plaintext storage', () => {
    const key32 = Buffer.alloc(32, 7).toString('base64');
    const cfg = makeConfig({ CREDENTIALS_ENCRYPTION_KEY: key32, NODE_ENV: 'production' });
    const enc = new EncryptionService(cfg);
    const svc = new AiProviderSecretService(enc, cfg);

    const secret = 'sk-live-super-secret-value-98765';
    const cipher = svc.encrypt(secret);
    expect(cipher).not.toContain(secret);
    expect(cipher.startsWith('v1:')).toBe(true);
    expect(svc.decrypt(cipher)).toBe(secret);
  });

  it('refuses to store API keys in production if no 32-byte encryption key is configured', () => {
    const cfg = makeConfig({ NODE_ENV: 'production', JWT_SECRET: 'some-jwt-secret-1234567890' });
    const enc = new EncryptionService(cfg);
    const svc = new AiProviderSecretService(enc, cfg);
    expect(() => svc.encrypt('sk-test-1234')).toThrow(ServiceUnavailableException);
  });

  it('uses AES-256-GCM derived key in non-production when explicit encryption key is absent', () => {
    const cfg = makeConfig({ NODE_ENV: 'test', JWT_SECRET: 'dev-jwt-secret-minimum-16-chars' });
    const enc = new EncryptionService(cfg);
    const svc = new AiProviderSecretService(enc, cfg);

    const cipher = svc.encrypt('gsk_dev_secret_123456789');
    expect(cipher.startsWith('dev-v1:')).toBe(true);
    expect(cipher).not.toContain('gsk_dev_secret');
    expect(svc.decrypt(cipher)).toBe('gsk_dev_secret_123456789');
  });

  it('validates custom provider base URLs and blocks SSRF/invalid protocols', () => {
    expect(validateProviderBaseUrl('https://api.example.com/v1/')).toBe('https://api.example.com/v1');
    expect(validateProviderBaseUrl('http://localhost:11434/v1')).toBe('http://localhost:11434/v1');
    expect(() => validateProviderBaseUrl('javascript:alert(1)')).toThrow();
    expect(() => validateProviderBaseUrl('file:///etc/passwd')).toThrow();
    expect(() => validateProviderBaseUrl('http://169.254.169.254/latest/meta-data')).toThrow();
    expect(() => validateProviderBaseUrl('https://user:pass@api.example.com/v1')).toThrow();
    expect(() => validateProviderBaseUrl('not-a-url')).toThrow();
  });

  it('scrubs secrets and Bearer tokens from provider error messages', () => {
    const raw = new Error('Auth failed: Bearer sk-1234567890abcdef and key AIzaSyA123456789012345');
    const clean = sanitizeProviderError(raw, ['sk-1234567890abcdef']);
    expect(clean).not.toContain('sk-1234567890abcdef');
    expect(clean).not.toContain('AIzaSyA123456789012345');
    expect(clean).toContain('[REDACTED]');
  });

  it('falls back from Priority 1 to Priority 2 when Priority 1 fails, and reports clear error if none configured', async () => {
    const cfg = makeConfig({ NODE_ENV: 'test', JWT_SECRET: 'test-jwt-secret-1234567890' });
    const secrets = new AiProviderSecretService(new EncryptionService(cfg), cfg);

    const p1 = {
      id: '11111111-1111-4111-8111-111111111111',
      providerType: 'gemini',
      displayName: 'Gemini Primary',
      protocol: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-2.5-flash',
      encryptedApiKey: secrets.encrypt('AIzaPrimarySecret123456'),
      priority: 1,
      enabled: true,
      timeoutMs: 10000,
    };
    const p2 = {
      id: '22222222-2222-4222-8222-222222222222',
      providerType: 'groq',
      displayName: 'Groq Backup',
      protocol: 'openai_compatible',
      baseUrl: 'https://api.groq.com/openai/v1',
      model: 'llama-3.3-70b-versatile',
      encryptedApiKey: secrets.encrypt('gsk_BackupSecret123456'),
      priority: 2,
      enabled: true,
      timeoutMs: 10000,
    };

    const prismaMock = {
      aiProviderConfig: {
        findMany: jest.fn().mockResolvedValue([p1, p2]),
      },
    };
    const geminiAdapter = {
      complete: jest.fn().mockRejectedValue(new Error('503 Service Unavailable')),
      testConnection: jest.fn(),
    };
    const openAiAdapter = {
      complete: jest.fn().mockResolvedValue({ content: '{"ok":true}' }),
      testConnection: jest.fn(),
    };
    const anthropicAdapter = {
      complete: jest.fn(),
      testConnection: jest.fn(),
    };

    const registry = new AiProviderRegistryService(
      prismaMock as never,
      secrets,
      openAiAdapter as never,
      geminiAdapter as never,
      anthropicAdapter as never,
    );

    const res = await registry.completeWithFallback({
      messages: [{ role: 'user', content: 'Summarize orders' }],
    });
    expect(geminiAdapter.complete).toHaveBeenCalledTimes(1);
    expect(openAiAdapter.complete).toHaveBeenCalledTimes(1);
    expect(res.providerName).toBe('Groq Backup');
    expect(res.content).toBe('{"ok":true}');

    // When no provider is configured -> actionable error
    prismaMock.aiProviderConfig.findMany.mockResolvedValueOnce([]);
    await expect(
      registry.completeWithFallback({ messages: [{ role: 'user', content: 'Hi' }] }),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('OpenAiCompatibleAdapter handles reasoning models with empty content and retries transient 503', async () => {
    const origFetch = global.fetch;
    try {
      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 503,
          text: async () => 'temporary overload',
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{ message: { content: '', reasoning: 'OK' } }],
          }),
        });
      global.fetch = fetchMock as unknown as typeof fetch;

      const adapter = new OpenAiCompatibleAdapter();
      const res = await adapter.complete(
        {
          id: 'p1',
          providerType: 'groq',
          displayName: 'Groq',
          protocol: 'openai_compatible',
          baseUrl: 'https://api.groq.com/openai/v1',
          model: 'openai/gpt-oss-120b',
          apiKey: 'gsk_test',
          timeoutMs: 10_000,
        },
        { messages: [{ role: 'user', content: 'Reply with OK.' }], maxTokens: 128 },
      );
      expect(res.content).toBe('OK');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      global.fetch = origFetch;
    }
  });

  it('GeminiAdapter retries transient 503 and ignores thought parts', async () => {
    const origFetch = global.fetch;
    try {
      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 503,
          text: async () => 'high demand',
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    { text: 'internal thinking...', thought: true },
                    { text: 'OK' },
                  ],
                },
              },
            ],
          }),
        });
      global.fetch = fetchMock as unknown as typeof fetch;

      const adapter = new GeminiAdapter();
      const res = await adapter.complete(
        {
          id: 'p2',
          providerType: 'gemini',
          displayName: 'Google Gemini',
          protocol: 'gemini',
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          model: 'gemini-2.5-flash',
          apiKey: 'AIzaTest1234567890',
          timeoutMs: 10_000,
        },
        { messages: [{ role: 'user', content: 'Reply with OK.' }], maxTokens: 128 },
      );
      expect(res.content).toBe('OK');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      global.fetch = origFetch;
    }
  });

  it('retries without strict response_format when Groq returns json_validate_failed on reasoning models', async () => {
    const adapter = new OpenAiCompatibleAdapter();
    const origFetch = global.fetch;
    const bodies: Array<Record<string, unknown>> = [];
    const fetchMock = jest.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.body) {
        bodies.push(JSON.parse(String(init.body)));
      }
      if (bodies.length === 1) {
        return {
          ok: false,
          status: 400,
          text: async () =>
            JSON.stringify({
              error: {
                code: 'json_validate_failed',
                message: 'Failed to generate JSON.',
              },
            }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: '{"executiveSummary":"ok"}' } }],
        }),
      };
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    try {
      const res = await adapter.complete(
        {
          id: 'p-groq-json',
          providerType: 'groq',
          displayName: 'Groq',
          protocol: 'openai_compatible',
          baseUrl: 'https://api.groq.com/openai/v1',
          model: 'openai/gpt-oss-120b',
          apiKey: 'gsk_secret',
          timeoutMs: 10000,
        },
        {
          messages: [{ role: 'user', content: 'Return JSON' }],
          jsonMode: true,
          maxTokens: 1200,
        },
      );
      expect(res.content).toBe('{"executiveSummary":"ok"}');
      expect(bodies).toHaveLength(2);
      expect(bodies[0].response_format).toEqual({ type: 'json_object' });
      expect(bodies[0].max_tokens).toBe(3500);
      expect(bodies[1].response_format).toBeUndefined();
      expect(bodies[1].max_tokens).toBe(4096);
    } finally {
      global.fetch = origFetch;
    }
  });
  const groqRuntime = {
    id: 'p-groq-tools',
    providerType: 'groq',
    displayName: 'Groq',
    protocol: 'openai_compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'openai/gpt-oss-120b',
    apiKey: 'gsk_secret',
    timeoutMs: 10000,
  };
  const toolCall400 = {
    ok: false,
    status: 400,
    text: async () =>
      JSON.stringify({
        error: {
          code: 'tool_use_failed',
          message: 'Tool choice is none, but model called a tool',
        },
      }),
  };

  it('retries once with a no-tools instruction when the model calls a tool nobody sent', async () => {
    const adapter = new OpenAiCompatibleAdapter();
    const origFetch = global.fetch;
    const bodies: Array<{ messages: Array<{ role: string; content: string }> }> = [];
    const fetchMock = jest.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      if (bodies.length === 1) return toolCall400;
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'Answer' } }] }) };
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    try {
      const res = await adapter.complete(groqRuntime as never, { messages: [{ role: 'user', content: 'Hi' }] });
      expect(res.content).toBe('Answer');
      expect(bodies).toHaveLength(2);
      expect(bodies[0].messages).toHaveLength(1);
      const last = bodies[1].messages[bodies[1].messages.length - 1];
      expect(last.role).toBe('system');
      expect(last.content).toBe(NO_TOOLS_INSTRUCTION);
    } finally {
      global.fetch = origFetch;
    }
  });

  it('retries the unrequested tool call only once, then fails with a clean error', async () => {
    const adapter = new OpenAiCompatibleAdapter();
    const origFetch = global.fetch;
    const fetchMock = jest.fn().mockResolvedValue(toolCall400);
    global.fetch = fetchMock as unknown as typeof fetch;
    try {
      await expect(
        adapter.complete(groqRuntime as never, { messages: [{ role: 'user', content: 'Hi' }] }),
      ).rejects.toThrow(/HTTP 400 from Groq/);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      global.fetch = origFetch;
    }
  });
});

import { describe, expect, it } from 'vitest';

import type { AiProviderCatalogItem, SafeAiProviderView } from '../api/ai-reports';
import {
  canGenerateAiReports,
  canManageAiApiKeys,
  formatBytes,
  formatDurationMs,
  moveItemByDelta,
  pickDefaultProvider,
  reorderItemsById,
  validateProviderForm,
} from './m1-09-ai-reports-helpers';

const geminiCatalog: AiProviderCatalogItem = {
  providerType: 'gemini',
  label: 'Google Gemini',
  labelAr: 'جوجل جيميني',
  protocol: 'gemini',
  defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  baseUrlEditable: false,
  baseUrlRequired: false,
  apiKeyRequired: true,
  defaultModel: 'gemini-2.5-flash',
  suggestedModels: ['gemini-2.5-flash'],
  supportsAudioTranscription: true,
  protocolDescription: 'Gemini REST API',
  protocolDescriptionAr: 'واجهة Gemini',
};

const customCatalog: AiProviderCatalogItem = {
  providerType: 'custom',
  label: 'Custom (OpenAI-Compatible)',
  labelAr: 'مزود مخصص',
  protocol: 'openai_compatible',
  defaultBaseUrl: '',
  baseUrlEditable: true,
  baseUrlRequired: true,
  apiKeyRequired: false,
  defaultModel: '',
  suggestedModels: [],
  supportsAudioTranscription: true,
  protocolDescription: 'OpenAI-compatible',
  protocolDescriptionAr: 'متوافق مع OpenAI',
};

describe('M1-09 AI Reports frontend helpers', () => {
  it('reorders providers accurately via drag-and-drop and keyboard delta', () => {
    const list = [{ id: 'gemini' }, { id: 'groq' }, { id: 'anthropic' }];
    expect(reorderItemsById(list, 'groq', 'gemini').map((i) => i.id)).toEqual([
      'groq',
      'gemini',
      'anthropic',
    ]);
    expect(moveItemByDelta(list, 'anthropic', -1).map((i) => i.id)).toEqual([
      'gemini',
      'anthropic',
      'groq',
    ]);
    expect(moveItemByDelta(list, 'gemini', -1).map((i) => i.id)).toEqual([
      'gemini',
      'groq',
      'anthropic',
    ]);
  });

  it('validates predefined and custom provider forms and allows blank key on edit', () => {
    // New Gemini requires API key
    expect(
      validateProviderForm({
        catalogItem: geminiCatalog,
        isEdit: false,
        displayName: 'Google Gemini',
        baseUrl: '',
        model: 'gemini-2.5-flash',
        apiKey: '',
      }),
    ).toContain('API key is required');

    // Editing Gemini allows blank API key (preserves existing encrypted secret)
    expect(
      validateProviderForm({
        catalogItem: geminiCatalog,
        isEdit: true,
        displayName: 'Google Gemini',
        baseUrl: '',
        model: 'gemini-2.5-flash',
        apiKey: '',
      }),
    ).toBeNull();

    // Custom provider requires display name, valid http(s) URL, and model
    expect(
      validateProviderForm({
        catalogItem: customCatalog,
        isEdit: false,
        displayName: '',
        baseUrl: 'https://llm.local/v1',
        model: 'llama3',
        apiKey: '',
      }),
    ).toContain('Display name is required');

    expect(
      validateProviderForm({
        catalogItem: customCatalog,
        isEdit: false,
        displayName: 'Local Ollama',
        baseUrl: 'ftp://bad.host',
        model: 'llama3',
        apiKey: '',
      }),
    ).toContain('http:// or https://');

    expect(
      validateProviderForm({
        catalogItem: customCatalog,
        isEdit: false,
        displayName: 'Local Ollama',
        baseUrl: 'http://localhost:11434/v1',
        model: 'llama3.2',
        apiKey: '',
      }),
    ).toBeNull();
  });

  it('enforces RBAC: super_admin-only for API keys, admin roles for generation', () => {
    expect(canManageAiApiKeys('super_admin')).toBe(true);
    expect(canManageAiApiKeys('wh_manager')).toBe(false);
    expect(canManageAiApiKeys('finance')).toBe(false);
    expect(canManageAiApiKeys('viewer')).toBe(false);

    expect(canGenerateAiReports('super_admin')).toBe(true);
    expect(canGenerateAiReports('wh_manager')).toBe(true);
    expect(canGenerateAiReports('finance')).toBe(true);
    expect(canGenerateAiReports('inventory_controller')).toBe(true);
    expect(canGenerateAiReports('viewer')).toBe(false);
    expect(canGenerateAiReports('wh_operator')).toBe(false);
  });

  it('picks the highest-priority enabled provider and formats file metadata', () => {
    const providers = [
      { id: 'a', priority: 2, enabled: true } as SafeAiProviderView,
      { id: 'b', priority: 1, enabled: false } as SafeAiProviderView,
      { id: 'c', priority: 3, enabled: true } as SafeAiProviderView,
    ];
    expect(pickDefaultProvider(providers)?.id).toBe('a');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatDurationMs(2350)).toBe('2.4s');
  });
});

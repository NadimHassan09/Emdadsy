import type { AiProviderCatalogItem, SafeAiProviderView } from '../api/ai-reports';

/**
 * Pure helper to reorder an array of items when dragging `fromId` onto `toId`.
 */
export function reorderItemsById<T extends { id: string }>(
  items: readonly T[],
  fromId: string,
  toId: string,
): T[] {
  if (fromId === toId) return [...items];
  const fromIdx = items.findIndex((i) => i.id === fromId);
  const toIdx = items.findIndex((i) => i.id === toId);
  if (fromIdx < 0 || toIdx < 0) return [...items];
  const next = [...items];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

/**
 * Move item up (-1) or down (+1) by one slot for accessible keyboard reordering.
 */
export function moveItemByDelta<T extends { id: string }>(
  items: readonly T[],
  id: string,
  delta: -1 | 1,
): T[] {
  const idx = items.findIndex((i) => i.id === id);
  const target = idx + delta;
  if (idx < 0 || target < 0 || target >= items.length) return [...items];
  const next = [...items];
  const [moved] = next.splice(idx, 1);
  next.splice(target, 0, moved);
  return next;
}

export interface ProviderFormValidationInput {
  catalogItem: AiProviderCatalogItem | undefined;
  isEdit: boolean;
  displayName: string;
  baseUrl: string;
  model: string;
  apiKey: string;
}

export function validateProviderForm(input: ProviderFormValidationInput): string | null {
  const { catalogItem, isEdit, displayName, baseUrl, model, apiKey } = input;
  if (!catalogItem) return 'Please select a valid AI provider.';
  if (catalogItem.providerType === 'custom' && !displayName.trim()) {
    return 'Display name is required for a custom provider.';
  }
  if (!model.trim()) {
    return 'Model identifier is required.';
  }
  if (catalogItem.baseUrlRequired && !baseUrl.trim()) {
    return 'API base URL is required for custom providers.';
  }
  if (baseUrl.trim()) {
    try {
      const parsed = new URL(baseUrl.trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return 'API base URL must start with http:// or https://.';
      }
    } catch {
      return 'Enter a valid API base URL (e.g. https://api.example.com/v1).';
    }
  }
  if (!isEdit && catalogItem.apiKeyRequired && !apiKey.trim()) {
    return `API key is required for ${catalogItem.label}.`;
  }
  return null;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDurationMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function canManageAiApiKeys(role: string | undefined | null): boolean {
  return role === 'super_admin';
}

export function canGenerateAiReports(role: string | undefined | null): boolean {
  return (
    role === 'super_admin' ||
    role === 'wh_manager' ||
    role === 'finance' ||
    role === 'inventory_controller'
  );
}

export function pickDefaultProvider(providers: readonly SafeAiProviderView[]): SafeAiProviderView | null {
  return (
    providers
      .filter((p) => p.enabled)
      .slice()
      .sort((a, b) => a.priority - b.priority)[0] ?? null
  );
}

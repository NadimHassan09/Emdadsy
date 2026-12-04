import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AiProviderConfig } from '@prisma/client';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AiProviderRegistryService } from './ai-provider-registry.service';
import { AiProviderSecretService } from './ai-provider-secret.service';
import {
  AI_PROVIDER_CATALOG,
  AiConnectionTestResult,
  getProviderCatalogItem,
  maskApiKey,
  sanitizeProviderError,
  validateProviderBaseUrl,
} from './ai-providers.types';
import {
  CreateAiProviderDto,
  ReorderAiProvidersDto,
  UpdateAiProviderDto,
} from './dto/ai-provider.dto';

export interface SafeAiProviderView {
  id: string;
  providerType: string;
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
  lastTestStatus: string | null;
  lastTestError: string | null;
  discoveredModels: string[];
  createdAt: string;
  updatedAt: string;
}

@Injectable()
export class AiProvidersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: AiProviderSecretService,
    private readonly registry: AiProviderRegistryService,
    private readonly audit: AuditLogService,
  ) {}

  getCatalog() {
    return AI_PROVIDER_CATALOG;
  }

  toSafeView(row: AiProviderConfig): SafeAiProviderView {
    return {
      id: row.id,
      providerType: row.providerType,
      displayName: row.displayName,
      protocol: row.protocol,
      baseUrl: row.baseUrl,
      model: row.model,
      apiKeyMasked: row.apiKeyMasked,
      hasApiKey: row.hasApiKey,
      priority: row.priority,
      enabled: row.enabled,
      timeoutMs: row.timeoutMs,
      lastTestAt: row.lastTestAt ? row.lastTestAt.toISOString() : null,
      lastTestStatus: row.lastTestStatus,
      lastTestError: row.lastTestError,
      discoveredModels: Array.isArray(row.discoveredModels)
        ? (row.discoveredModels as string[])
        : [],
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async list(): Promise<SafeAiProviderView[]> {
    const rows = await this.prisma.aiProviderConfig.findMany({
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map((r) => this.toSafeView(r));
  }

  async hasActiveProvider(): Promise<{ configured: boolean; activeCount: number; defaultProvider: string | null }> {
    const rows = await this.prisma.aiProviderConfig.findMany({
      where: { enabled: true },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, displayName: true, providerType: true, model: true },
    });
    const top = rows[0];
    return {
      configured: rows.length > 0,
      activeCount: rows.length,
      defaultProvider: top ? `${top.displayName} (${top.model})` : null,
    };
  }

  async create(user: AuthPrincipal, dto: CreateAiProviderDto): Promise<SafeAiProviderView> {
    const catalog = getProviderCatalogItem(dto.providerType);
    if (!catalog) {
      throw new BadRequestException(`Unsupported provider type "${dto.providerType}".`);
    }

    const displayName = (dto.displayName?.trim() || catalog.label).slice(0, 120);
    if (dto.providerType === 'custom' && !dto.displayName?.trim()) {
      throw new BadRequestException('Custom provider requires a display name.');
    }

    const model = dto.model.trim();
    if (!model) {
      throw new BadRequestException('Model identifier is required.');
    }

    let baseUrl: string | null = catalog.defaultBaseUrl || null;
    if (catalog.baseUrlRequired || dto.baseUrl?.trim()) {
      if (!dto.baseUrl?.trim()) {
        throw new BadRequestException('API base URL is required for custom providers.');
      }
      try {
        baseUrl = validateProviderBaseUrl(dto.baseUrl);
      } catch (err) {
        throw new BadRequestException(err instanceof Error ? err.message : 'Invalid base URL.');
      }
    }

    const rawKey = dto.apiKey?.trim() || '';
    if (catalog.apiKeyRequired && !rawKey) {
      throw new BadRequestException(`API key is required for ${catalog.label}.`);
    }

    const encryptedApiKey = rawKey ? this.secrets.encrypt(rawKey) : null;
    const apiKeyMasked = rawKey ? maskApiKey(rawKey) : null;

    const maxRow = await this.prisma.aiProviderConfig.aggregate({
      _max: { priority: true },
    });
    const nextPriority = (maxRow._max.priority ?? 0) + 1;

    const created = await this.prisma.aiProviderConfig.create({
      data: {
        providerType: dto.providerType,
        displayName,
        protocol: catalog.protocol,
        baseUrl,
        model,
        encryptedApiKey,
        apiKeyMasked,
        hasApiKey: Boolean(encryptedApiKey),
        priority: nextPriority,
        enabled: dto.enabled ?? true,
        timeoutMs: dto.timeoutMs ?? 45_000,
        createdBy: user.id,
        updatedBy: user.id,
      },
    });

    await this.audit.logBestEffort(
      this.audit.fromPrincipal(user, {
        action: 'ai_provider.create',
        resourceType: 'ai_provider_config',
        resourceId: created.id,
        newState: {
          providerType: created.providerType,
          displayName: created.displayName,
          model: created.model,
          priority: created.priority,
          enabled: created.enabled,
          hasApiKey: created.hasApiKey,
        },
      }),
    );

    return this.toSafeView(created);
  }

  async update(
    user: AuthPrincipal,
    id: string,
    dto: UpdateAiProviderDto,
  ): Promise<SafeAiProviderView> {
    const existing = await this.prisma.aiProviderConfig.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('AI provider configuration not found.');
    }

    const catalog = getProviderCatalogItem(existing.providerType);
    let baseUrl = existing.baseUrl;
    if (dto.baseUrl !== undefined) {
      const trimmedUrl = dto.baseUrl.trim();
      if (!trimmedUrl) {
        if (catalog?.baseUrlRequired) {
          throw new BadRequestException('API base URL is required for custom providers.');
        }
        baseUrl = catalog?.defaultBaseUrl || null;
      } else {
        try {
          baseUrl = validateProviderBaseUrl(trimmedUrl);
        } catch (err) {
          throw new BadRequestException(err instanceof Error ? err.message : 'Invalid base URL.');
        }
      }
    }

    const nextKey = dto.apiKey?.trim();
    const keyPatch = nextKey
      ? {
          encryptedApiKey: this.secrets.encrypt(nextKey),
          apiKeyMasked: maskApiKey(nextKey),
          hasApiKey: true,
        }
      : {};

    const updated = await this.prisma.aiProviderConfig.update({
      where: { id },
      data: {
        ...(dto.displayName !== undefined ? { displayName: dto.displayName.trim() } : {}),
        ...(dto.model !== undefined ? { model: dto.model.trim() } : {}),
        ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
        ...(dto.timeoutMs !== undefined ? { timeoutMs: dto.timeoutMs } : {}),
        baseUrl,
        ...keyPatch,
        updatedBy: user.id,
      },
    });

    await this.audit.logBestEffort(
      this.audit.fromPrincipal(user, {
        action: 'ai_provider.update',
        resourceType: 'ai_provider_config',
        resourceId: updated.id,
        newState: {
          displayName: updated.displayName,
          model: updated.model,
          enabled: updated.enabled,
          keyRotated: Boolean(nextKey),
        },
      }),
    );

    return this.toSafeView(updated);
  }

  async delete(user: AuthPrincipal, id: string): Promise<{ deleted: true }> {
    const existing = await this.prisma.aiProviderConfig.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('AI provider configuration not found.');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.aiProviderConfig.delete({ where: { id } });
      const remaining = await tx.aiProviderConfig.findMany({
        orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
        select: { id: true },
      });
      for (let i = 0; i < remaining.length; i++) {
        await tx.aiProviderConfig.update({
          where: { id: remaining[i].id },
          data: { priority: i + 1 },
        });
      }
    });

    await this.audit.logBestEffort(
      this.audit.fromPrincipal(user, {
        action: 'ai_provider.delete',
        resourceType: 'ai_provider_config',
        resourceId: id,
        previousState: {
          providerType: existing.providerType,
          displayName: existing.displayName,
          model: existing.model,
        },
      }),
    );

    return { deleted: true };
  }

  async reorder(user: AuthPrincipal, dto: ReorderAiProvidersDto): Promise<SafeAiProviderView[]> {
    const existing = await this.prisma.aiProviderConfig.findMany({
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
      select: { id: true },
    });
    const existingIds = new Set(existing.map((r) => r.id));
    const uniqueRequested = Array.from(new Set(dto.orderedIds));
    for (const id of uniqueRequested) {
      if (!existingIds.has(id)) {
        throw new BadRequestException(`Unknown provider ID in reorder list: ${id}`);
      }
    }
    const remainingIds = existing.map((r) => r.id).filter((id) => !uniqueRequested.includes(id));
    const finalOrder = [...uniqueRequested, ...remainingIds];

    await this.prisma.$transaction(async (tx) => {
      for (let i = 0; i < finalOrder.length; i++) {
        await tx.aiProviderConfig.update({
          where: { id: finalOrder[i] },
          data: { priority: i + 1, updatedBy: user.id },
        });
      }
    });

    await this.audit.logBestEffort(
      this.audit.fromPrincipal(user, {
        action: 'ai_provider.reorder',
        resourceType: 'ai_provider_config',
        resourceId: finalOrder[0],
        newState: { orderedIds: finalOrder },
      }),
    );

    return this.list();
  }

  async testConnection(
    user: AuthPrincipal,
    id: string,
  ): Promise<{ provider: SafeAiProviderView; result: AiConnectionTestResult }> {
    const existing = await this.prisma.aiProviderConfig.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('AI provider configuration not found.');
    }

    let result: AiConnectionTestResult;
    try {
      const runtime = this.registry.toRuntime(existing);
      result = await this.registry.testRuntime(runtime);
    } catch (err) {
      result = {
        ok: false,
        latencyMs: 0,
        message: sanitizeProviderError(err),
      };
    }

    const updated = await this.prisma.aiProviderConfig.update({
      where: { id },
      data: {
        lastTestAt: new Date(),
        lastTestStatus: result.ok ? 'success' : 'failed',
        lastTestError: result.ok ? null : result.message,
        ...(result.discoveredModels ? { discoveredModels: result.discoveredModels } : {}),
        updatedBy: user.id,
      },
    });

    await this.audit.logBestEffort(
      this.audit.fromPrincipal(user, {
        action: 'ai_provider.test',
        resourceType: 'ai_provider_config',
        resourceId: id,
        newState: {
          ok: result.ok,
          latencyMs: result.latencyMs,
        },
      }),
    );

    return { provider: this.toSafeView(updated), result };
  }
}

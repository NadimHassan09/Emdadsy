import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AuditLogService } from '../../common/audit/audit-log.service';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { BUILTIN_REPORTS, ReportOutputFormat } from './builtin-reports.catalog';
import {
  CreateReportTemplateDto,
  SaveTemplateFromChatDto,
  UpdateReportTemplateDto,
} from './dto/ai-reports.dto';
import { validateReportingQuerySpec } from './reporting-query/reporting-schema.allowlist';

@Injectable()
export class AiReportTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
  ) {}

  getBuiltinReports() {
    return BUILTIN_REPORTS;
  }

  async listCustomTemplates(user: AuthPrincipal) {
    const where: Prisma.AiReportTemplateWhereInput =
      user.tenantScope === 'all'
        ? {}
        : { OR: [{ companyId: null }, { companyId: user.companyId ?? undefined }] };

    return this.prisma.aiReportTemplate.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }],
    });
  }

  async getTemplateById(user: AuthPrincipal, id: string) {
    const row = await this.prisma.aiReportTemplate.findUnique({ where: { id } });
    if (!row) {
      throw new NotFoundException('Report template not found.');
    }
    if (user.tenantScope !== 'all' && row.companyId && row.companyId !== user.companyId) {
      throw new ForbiddenException('You do not have access to this report template.');
    }
    return row;
  }

  async createManual(user: AuthPrincipal, dto: CreateReportTemplateDto) {
    // Validate querySpec strictly against allowlist — never allows raw SQL or PII fields
    const { spec } = validateReportingQuerySpec(dto.querySpec);

    const companyId =
      user.tenantScope === 'all' ? (dto.companyId ?? null) : (user.companyId ?? null);

    const supportedFormats: ReportOutputFormat[] =
      dto.supportedFormats && dto.supportedFormats.length > 0
        ? Array.from(new Set(dto.supportedFormats))
        : ['pdf', 'xlsx', 'csv'];

    const preferredFormat: ReportOutputFormat =
      dto.preferredFormat && supportedFormats.includes(dto.preferredFormat)
        ? dto.preferredFormat
        : supportedFormats[0];

    const created = await this.prisma.aiReportTemplate.create({
      data: {
        companyId,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        instructions: dto.instructions.trim(),
        querySpecJson: spec as unknown as Prisma.InputJsonValue,
        defaultFiltersJson: dto.defaultFilters
          ? (dto.defaultFilters as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        supportedFormats: supportedFormats as unknown as Prisma.InputJsonValue,
        preferredFormat,
        source: 'manual',
        createdBy: user.id,
        updatedBy: user.id,
      },
    });

    await this.audit.logBestEffort(
      this.audit.fromPrincipal(user, {
        action: 'ai_report_template.create',
        resourceType: 'ai_report_template',
        resourceId: created.id,
        newState: { name: created.name, entity: spec.entity, source: 'manual' },
      }),
    );

    return created;
  }

  async saveFromChatSession(user: AuthPrincipal, dto: SaveTemplateFromChatDto) {
    const session = await this.prisma.aiReportChatSession.findUnique({
      where: { id: dto.sessionId },
    });
    if (!session) {
      throw new NotFoundException('Custom report chat session not found.');
    }
    if (session.userId !== user.id && user.role !== 'super_admin') {
      throw new ForbiddenException('You cannot save a template from another user session.');
    }

    const draft = session.draftSpecJson as {
      title?: string;
      description?: string;
      instructions?: string;
      querySpec?: unknown;
      preferredFormat?: ReportOutputFormat;
    } | null;

    if (!draft?.querySpec) {
      throw new BadRequestException(
        'The conversation does not yet have a finalized report specification. Continue chatting until the report is ready.',
      );
    }

    // Re-validate the finalized query spec through the strict allowlist
    const { spec } = validateReportingQuerySpec(draft.querySpec);

    const preferredFormat: ReportOutputFormat =
      dto.preferredFormat || draft.preferredFormat || (session.preferredFormat as ReportOutputFormat) || 'pdf';

    const created = await this.prisma.aiReportTemplate.create({
      data: {
        companyId: user.tenantScope === 'all' ? null : (user.companyId ?? null),
        name: dto.name.trim(),
        description: dto.description?.trim() || draft.description?.trim() || null,
        instructions:
          draft.instructions?.trim() ||
          `Generate the custom report "${dto.name.trim()}" based on the structured query specification.`,
        querySpecJson: spec as unknown as Prisma.InputJsonValue,
        defaultFiltersJson: Prisma.JsonNull,
        supportedFormats: ['pdf', 'xlsx', 'csv'],
        preferredFormat,
        source: 'chat',
        createdBy: user.id,
        updatedBy: user.id,
      },
    });

    await this.audit.logBestEffort(
      this.audit.fromPrincipal(user, {
        action: 'ai_report_template.save_from_chat',
        resourceType: 'ai_report_template',
        resourceId: created.id,
        newState: { name: created.name, entity: spec.entity, source: 'chat' },
      }),
    );

    return created;
  }

  async update(user: AuthPrincipal, id: string, dto: UpdateReportTemplateDto) {
    const existing = await this.getTemplateById(user, id);

    let validatedSpec: Prisma.InputJsonValue | undefined;
    if (dto.querySpec !== undefined) {
      const { spec } = validateReportingQuerySpec(dto.querySpec);
      validatedSpec = spec as unknown as Prisma.InputJsonValue;
    }

    const updated = await this.prisma.aiReportTemplate.update({
      where: { id: existing.id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description.trim() || null } : {}),
        ...(dto.instructions !== undefined ? { instructions: dto.instructions.trim() } : {}),
        ...(validatedSpec !== undefined ? { querySpecJson: validatedSpec } : {}),
        ...(dto.defaultFilters !== undefined
          ? { defaultFiltersJson: dto.defaultFilters as Prisma.InputJsonValue }
          : {}),
        ...(dto.supportedFormats !== undefined
          ? { supportedFormats: dto.supportedFormats as unknown as Prisma.InputJsonValue }
          : {}),
        ...(dto.preferredFormat !== undefined ? { preferredFormat: dto.preferredFormat } : {}),
        updatedBy: user.id,
      },
    });

    await this.audit.logBestEffort(
      this.audit.fromPrincipal(user, {
        action: 'ai_report_template.update',
        resourceType: 'ai_report_template',
        resourceId: updated.id,
        newState: { name: updated.name },
      }),
    );

    return updated;
  }

  async delete(user: AuthPrincipal, id: string): Promise<{ deleted: true }> {
    const existing = await this.getTemplateById(user, id);
    await this.prisma.aiReportTemplate.delete({ where: { id: existing.id } });

    await this.audit.logBestEffort(
      this.audit.fromPrincipal(user, {
        action: 'ai_report_template.delete',
        resourceType: 'ai_report_template',
        resourceId: existing.id,
        previousState: { name: existing.name },
      }),
    );

    return { deleted: true };
  }
}

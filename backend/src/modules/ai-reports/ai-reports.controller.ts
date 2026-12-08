import {
  BadRequestException,
  Body,
  CanActivate,
  Controller,
  Delete,
  ExecutionContext,
  ForbiddenException,
  Get,
  Injectable,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { UserRole } from '@prisma/client';
import { AuthGroup } from '../../common/auth/auth-groups';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { hidesMoney } from '../../common/auth/fixed-roles';
import { Roles } from '../../common/auth/roles.decorator';
import { RolesGuard } from '../../common/auth/roles.guard';
import { AiReportChatService } from './ai-report-chat.service';
import { AiReportTemplatesService } from './ai-report-templates.service';
import { AiReportsService } from './ai-reports.service';
import {
  CreateReportTemplateDto,
  GenerateBuiltinReportDto,
  GenerateCustomChatReportDto,
  GenerateTemplateReportDto,
  SaveTemplateFromChatDto,
  SendChatMessageDto,
  UpdateChatFormatDto,
  UpdateReportTemplateDto,
} from './dto/ai-reports.dto';
import { moneyFieldKeys, reportingEntityVisible } from './reporting-query/reporting-money';
import { REPORTING_ENTITIES } from './reporting-query/reporting-schema.allowlist';
import { SttService } from './stt/stt.service';

import type { Response } from 'express';

export const REPORT_ALLOWED_ROLES = new Set<UserRole>([
  UserRole.super_admin,
  UserRole.wh_manager,
  UserRole.finance,
  UserRole.inventory_controller,
  UserRole.viewer,
]);

@Injectable()
export class AiReportsRoleGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{ user?: AuthPrincipal }>();
    const role = req.user?.role;
    if (!role || !REPORT_ALLOWED_ROLES.has(role)) {
      throw new ForbiddenException('Your role does not have access to AI Reports.');
    }
    return true;
  }
}

@Controller('reports')
@UseGuards(RolesGuard, AiReportsRoleGuard)
@Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
export class AiReportsController {
  constructor(
    private readonly reports: AiReportsService,
    private readonly templates: AiReportTemplatesService,
    private readonly chat: AiReportChatService,
    private readonly stt: SttService,
  ) {}

  /** Permitted reporting entities & fields metadata for manual template creation UI. */
  @Get('schema')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  schema(@CurrentUser() user: AuthPrincipal) {
    // M1-06 (D-136 f): money-hidden roles see no money entity and no money field.
    const hide = hidesMoney(user?.role);
    return Object.values(REPORTING_ENTITIES)
      .filter((e) => reportingEntityVisible(user?.role, e.entity))
      .map((e) => (hide ? { ...e, fields: Object.fromEntries(Object.entries(e.fields).filter(([k]) => !moneyFieldKeys(e).includes(k))) } : e))
      .map((e) => ({
      entity: e.entity,
      label: e.label,
      description: e.description,
      defaultDateField: e.defaultDateField ?? null,
      fields: Object.values(e.fields).map((f) => ({
        key: f.key,
        label: f.label,
        type: f.type,
        filterable: Boolean(f.filterable),
        groupable: Boolean(f.groupable),
        aggregatable: Boolean(f.aggregatable),
      })),
    }));
  }

  /** Built-in reports + user-created custom templates grouped clearly. */
  @Get('templates')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  async listTemplates(@CurrentUser() user: AuthPrincipal) {
    const custom = await this.templates.listCustomTemplates(user);
    return {
      builtin: this.templates.getBuiltinReports(),
      custom,
    };
  }

  @Post('templates')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  createTemplate(@CurrentUser() user: AuthPrincipal, @Body() dto: CreateReportTemplateDto) {
    return this.templates.createManual(user, dto);
  }

  @Post('templates/from-chat')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  saveTemplateFromChat(@CurrentUser() user: AuthPrincipal, @Body() dto: SaveTemplateFromChatDto) {
    return this.templates.saveFromChatSession(user, dto);
  }

  @Patch('templates/:id')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  updateTemplate(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateReportTemplateDto,
  ) {
    return this.templates.update(user, id, dto);
  }

  @Delete('templates/:id')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  deleteTemplate(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.templates.delete(user, id);
  }

  /** Report generation endpoints (explicit admin action only). */
  @Post('generate/builtin')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  generateBuiltin(@CurrentUser() user: AuthPrincipal, @Body() dto: GenerateBuiltinReportDto) {
    return this.reports.generateBuiltin(user, dto);
  }

  @Post('generate/template')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  generateFromTemplate(
    @CurrentUser() user: AuthPrincipal,
    @Body() dto: GenerateTemplateReportDto,
  ) {
    return this.reports.generateFromTemplate(user, dto);
  }

  @Post('generate/chat')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  generateFromChat(@CurrentUser() user: AuthPrincipal, @Body() dto: GenerateCustomChatReportDto) {
    return this.reports.generateFromChat(user, dto);
  }

  /** Generated report history & downloads. */
  @Get('runs')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  listRuns(@CurrentUser() user: AuthPrincipal, @Query('limit') limit?: string) {
    return this.reports.listRuns(user, limit ? Number(limit) : 50);
  }

  @Get('runs/:id/download')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  async downloadRun(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const file = await this.reports.getDownloadArtifact(user, id);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Content-Length', String(file.buffer.length));
    res.send(file.buffer);
  }

  @Delete('runs/:id')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  deleteRun(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.reports.deleteRun(user, id);
  }

  /** Custom AI Report Designer chat (never executes DB queries or builds files during chat). */
  @Post('chat/message')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  sendChatMessage(@CurrentUser() user: AuthPrincipal, @Body() dto: SendChatMessageDto) {
    return this.chat.sendMessage(user, dto);
  }

  @Get('chat/:sessionId')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  getChatSession(
    @CurrentUser() user: AuthPrincipal,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
  ) {
    return this.chat.getSession(user, sessionId);
  }

  @Patch('chat/:sessionId/format')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  updateChatFormat(
    @CurrentUser() user: AuthPrincipal,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Body() dto: UpdateChatFormatDto,
  ) {
    return this.chat.updateFormat(user, sessionId, dto.preferredFormat);
  }

  /** Lightweight Speech-to-Text for custom report voice input. */
  @Get('stt/status')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  sttStatus() {
    return this.stt.getStatus();
  }

  @Post('stt/transcribe')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  @UseInterceptors(
    FileInterceptor('audio', {
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  transcribeAudio(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('language') language?: string,
  ) {
    if (!file) {
      throw new BadRequestException('Audio file field "audio" is required.');
    }
    return this.stt.transcribe({
      buffer: file.buffer,
      mimeType: file.mimetype,
      fileName: file.originalname,
      language: language?.trim() || undefined,
    });
  }
}

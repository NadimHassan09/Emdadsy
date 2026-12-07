import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';

import { AuthGroup } from '../../common/auth/auth-groups';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { Roles } from '../../common/auth/roles.decorator';
import { RolesGuard } from '../../common/auth/roles.guard';
import { AiReportsRoleGuard } from '../ai-reports/ai-reports.controller';
import { AiAssistantService } from './ai-assistant.service';
import { AssistantMessageDto, ConfirmAssistantReportDto } from './dto/ai-assistant.dto';

/**
 * AI assistant API. Same access as AI Reports (admin users with a report role), within the user's own
 * role limits. Read-only: nothing here changes business data.
 */
@Controller('assistant')
@UseGuards(RolesGuard, AiReportsRoleGuard)
@Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
export class AiAssistantController {
  constructor(private readonly assistant: AiAssistantService) {}

  @Post('chat/message')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  sendMessage(@CurrentUser() user: AuthPrincipal, @Body() dto: AssistantMessageDto) {
    return this.assistant.sendMessage(user, dto);
  }

  @Get('chat')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  listChats(@CurrentUser() user: AuthPrincipal) {
    return this.assistant.listSessions(user);
  }

  @Get('chat/:sessionId')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  getChat(@CurrentUser() user: AuthPrincipal, @Param('sessionId', ParseUUIDPipe) sessionId: string) {
    return this.assistant.getSession(user, sessionId);
  }

  /** The user confirms the saved report design; only now is the file built. */
  @Post('chat/:sessionId/report/confirm')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  confirmReport(
    @CurrentUser() user: AuthPrincipal,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Body() dto: ConfirmAssistantReportDto,
  ) {
    return this.assistant.confirmReport(user, sessionId, dto);
  }
}

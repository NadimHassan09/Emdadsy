import {
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  Get,
  Injectable,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';

import { AuthGroup } from '../../common/auth/auth-groups';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { Roles } from '../../common/auth/roles.decorator';
import { RolesGuard } from '../../common/auth/roles.guard';
import { AiAssistantService } from './ai-assistant.service';
import { AssistantMessageDto, ConfirmAssistantReportDto } from './dto/ai-assistant.dto';

/** For now only the super admin may use the assistant (AI Reports access is separate and unchanged). */
export const ASSISTANT_ALLOWED_ROLES = new Set<UserRole>([UserRole.super_admin]);

@Injectable()
export class AssistantRoleGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{ user?: AuthPrincipal }>();
    const role = req.user?.role;
    if (!role || !ASSISTANT_ALLOWED_ROLES.has(role)) {
      throw new ForbiddenException('The AI assistant is available to the super admin only.');
    }
    return true;
  }
}

/** AI assistant API. Super admin only for now. Read-only: nothing here changes business data. */
@Controller('assistant')
@UseGuards(RolesGuard, AssistantRoleGuard)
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

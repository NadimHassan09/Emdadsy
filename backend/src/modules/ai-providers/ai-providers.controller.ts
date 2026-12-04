import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';

import { AuthGroup } from '../../common/auth/auth-groups';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { Roles } from '../../common/auth/roles.decorator';
import { RolesGuard } from '../../common/auth/roles.guard';
import { SuperAdminGuard } from '../../common/auth/super-admin.guard';
import { AiProvidersService } from './ai-providers.service';
import {
  CreateAiProviderDto,
  ReorderAiProvidersDto,
  UpdateAiProviderDto,
} from './dto/ai-provider.dto';

/**
 * AI Provider & API Key management endpoints for AI Reports.
 * Strictly restricted to super_admin via SuperAdminGuard.
 */
@Controller('reports/providers')
@UseGuards(RolesGuard)
export class AiProvidersController {
  constructor(private readonly providers: AiProvidersService) {}

  @Get('status')
  @Roles(AuthGroup.ADMIN, AuthGroup.OPERATOR)
  status() {
    return this.providers.hasActiveProvider();
  }

  @Get('catalog')
  @UseGuards(SuperAdminGuard)
  catalog() {
    return this.providers.getCatalog();
  }

  @Get()
  @UseGuards(SuperAdminGuard)
  list() {
    return this.providers.list();
  }

  @Post()
  @UseGuards(SuperAdminGuard)
  create(@CurrentUser() user: AuthPrincipal, @Body() dto: CreateAiProviderDto) {
    return this.providers.create(user, dto);
  }

  @Post('reorder')
  @UseGuards(SuperAdminGuard)
  reorder(@CurrentUser() user: AuthPrincipal, @Body() dto: ReorderAiProvidersDto) {
    return this.providers.reorder(user, dto);
  }

  @Patch(':id')
  @UseGuards(SuperAdminGuard)
  update(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAiProviderDto,
  ) {
    return this.providers.update(user, id, dto);
  }

  @Delete(':id')
  @UseGuards(SuperAdminGuard)
  remove(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.providers.delete(user, id);
  }

  @Post(':id/test')
  @UseGuards(SuperAdminGuard)
  testConnection(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    return this.providers.testConnection(user, id);
  }
}

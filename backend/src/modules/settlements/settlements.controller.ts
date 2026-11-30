import {
  Body,
  CanActivate,
  Controller,
  Delete,
  ExecutionContext,
  ForbiddenException,
  Get,
  Injectable,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { ParseUuidLoosePipe } from '../../common/pipes/parse-uuid-loose.pipe';
import { IsUuidLoose } from '../../common/validators/is-uuid-loose';
import { canManageSettlements, canReadSettlements } from './settlement-permissions';
import { SettlementsService } from './settlements.service';

/** Reads for finance readers; every change for Super Admin and Finance only. */
@Injectable()
export class SettlementsAccessGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{ user?: AuthPrincipal; method?: string }>();
    const user = req.user;
    if (!user) return false;
    const method = (req.method ?? 'GET').toUpperCase();
    const ok = method === 'GET' || method === 'HEAD' ? canReadSettlements(user.role) : canManageSettlements(user.role);
    if (!ok) throw new ForbiddenException('You do not have permission for this settlement action.');
    return true;
  }
}

export class ListSettlementsQueryDto {
  @IsOptional()
  @IsUuidLoose()
  companyId?: string;

  @IsOptional()
  @IsIn(['draft', 'issued', 'settled', 'cancelled'])
  status?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}

export class CreateSettlementDto {
  @IsUuidLoose()
  companyId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  idempotencyKey?: string;
}

export class CustomLineDto {
  @IsString()
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  amount!: number;

  @IsString()
  @MaxLength(500)
  reason!: string;
}

export class EditLineDto {
  @IsIn(['codFee', 'fulfillmentFee', 'shippingFee'])
  field!: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amount!: number;

  @IsString()
  @MaxLength(500)
  reason!: string;
}

export class SettleDto {
  @IsString()
  @MaxLength(200)
  reference!: string;

  @IsString()
  @MaxLength(500)
  reason!: string;

  @IsOptional()
  @IsIn(['collected', 'carry_forward'])
  negativeHandling?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  idempotencyKey?: string;
}

export class ReasonDto {
  @IsString()
  @MaxLength(500)
  reason!: string;
}

@Controller('settlements')
@UseGuards(SettlementsAccessGuard)
export class SettlementsController {
  constructor(private readonly settlements: SettlementsService) {}

  @Get()
  list(@CurrentUser() user: AuthPrincipal, @Query() query: ListSettlementsQueryDto) {
    return this.settlements.list(user, query);
  }

  @Get('dashboard')
  dashboard(@CurrentUser() user: AuthPrincipal, @Query('companyId') companyId?: string) {
    return this.settlements.dashboard(user, { companyId: companyId || undefined });
  }

  @Get('preview')
  preview(@CurrentUser() user: AuthPrincipal, @Query('companyId', ParseUuidLoosePipe) companyId: string) {
    return this.settlements.preview(user, { companyId });
  }

  @Post()
  create(@CurrentUser() user: AuthPrincipal, @Body() dto: CreateSettlementDto) {
    return this.settlements.createDraft(user, dto);
  }

  @Post('subscription-invoices/:invoiceId/waive')
  waive(
    @CurrentUser() user: AuthPrincipal,
    @Param('invoiceId', ParseUuidLoosePipe) invoiceId: string,
    @Body() dto: ReasonDto,
  ) {
    return this.settlements.waiveSubscription(user, invoiceId, dto);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.settlements.get(user, id);
  }

  @Get(':id/history')
  history(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.settlements.history(user, id);
  }

  @Delete(':id')
  deleteDraft(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.settlements.deleteDraft(user, id);
  }

  @Post(':id/lines')
  addCustomLine(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string, @Body() dto: CustomLineDto) {
    return this.settlements.addCustomLine(user, id, dto);
  }

  @Post(':id/lines/:lineId/edit')
  editLine(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Param('lineId', ParseUuidLoosePipe) lineId: string,
    @Body() dto: EditLineDto,
  ) {
    return this.settlements.editLine(user, id, lineId, dto);
  }

  @Post(':id/lines/:lineId/refresh')
  refreshLine(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Param('lineId', ParseUuidLoosePipe) lineId: string,
  ) {
    return this.settlements.refreshLine(user, id, lineId);
  }

  @Delete(':id/lines/:lineId')
  excludeLine(
    @CurrentUser() user: AuthPrincipal,
    @Param('id', ParseUuidLoosePipe) id: string,
    @Param('lineId', ParseUuidLoosePipe) lineId: string,
  ) {
    return this.settlements.excludeLine(user, id, lineId);
  }

  @Post(':id/issue')
  issue(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string) {
    return this.settlements.issue(user, id);
  }

  @Post(':id/settle')
  settle(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string, @Body() dto: SettleDto) {
    return this.settlements.settle(user, id, dto);
  }

  @Post(':id/reverse')
  reverse(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string, @Body() dto: ReasonDto) {
    return this.settlements.reverse(user, id, dto);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: AuthPrincipal, @Param('id', ParseUuidLoosePipe) id: string, @Body() dto: ReasonDto) {
    return this.settlements.cancel(user, id, dto);
  }
}

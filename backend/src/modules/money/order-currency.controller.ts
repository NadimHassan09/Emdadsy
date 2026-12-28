import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';

import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { Public } from '../../common/auth/public.decorator';
import { SuperAdminGuard } from '../../common/auth/super-admin.guard';
import { JwtClientAuthGuard } from '../client-portal/auth/jwt-client-auth.guard';
import { SwitchCurrencyDto } from './dto/switch-currency.dto';
import { OrderCurrencySwitchService } from './order-currency-switch.service';

/** D-161: the currency of new orders. All staff read it for their forms; only a super admin switches it. */
@Controller('money/order-currency')
export class OrderCurrencyController {
  constructor(private readonly currency: OrderCurrencySwitchService) {}

  @Get()
  status(@CurrentUser() user: AuthPrincipal) {
    return this.currency.status(user);
  }

  @Post()
  @HttpCode(200)
  @UseGuards(SuperAdminGuard)
  switchTo(@Body() body: SwitchCurrencyDto, @CurrentUser() user: AuthPrincipal) {
    return this.currency.switchTo(body, user);
  }
}

/** For a shop's forms: the currency only. No rate, no date. */
@Public()
@UseGuards(JwtClientAuthGuard)
@Controller('client/money/order-currency')
export class ClientOrderCurrencyController {
  constructor(private readonly currency: OrderCurrencySwitchService) {}

  @Get()
  forShop() {
    return this.currency.forShop();
  }
}

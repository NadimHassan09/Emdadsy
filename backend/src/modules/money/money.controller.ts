import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';

import { AuthGroup } from '../../common/auth/auth-groups';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { InternalAdminGuard } from '../../common/auth/internal-admin.guard';
import { Roles } from '../../common/auth/roles.decorator';
import { RolesGuard } from '../../common/auth/roles.guard';
import { SuperAdminGuard } from '../../common/auth/super-admin.guard';
import { RateApiDto, RateModeDto } from './dto/rate-api.dto';
import { SaveRateDto } from './dto/save-rate.dto';
import { FxRatesService } from './fx-rates.service';
import { RateApiService } from './rate-api.service';

/** D-161: the global exchange rate. A warehouse manager reads it; only a super admin changes it. */
@Controller('money')
@UseGuards(RolesGuard, InternalAdminGuard)
@Roles(AuthGroup.ADMIN)
export class MoneyController {
  constructor(
    private readonly rates: FxRatesService,
    private readonly rateApi: RateApiService,
  ) {}

  @Get('rate')
  async rate() {
    return { rate: await this.rates.current() };
  }

  @Get('rate/history')
  history() {
    return this.rates.history();
  }

  @Put('rate')
  @UseGuards(SuperAdminGuard)
  save(@Body() body: SaveRateDto, @CurrentUser() user: AuthPrincipal) {
    return this.rates.saveManual(body.newSypPerUsd, user, body);
  }

  @Get('rate/api')
  @UseGuards(SuperAdminGuard)
  apiSettings() {
    return this.rateApi.settings();
  }

  @Post('rate/api/test')
  @HttpCode(200)
  @UseGuards(SuperAdminGuard)
  testApi(@Body() body: RateApiDto) {
    return this.rateApi.test(body);
  }

  @Put('rate/api')
  @UseGuards(SuperAdminGuard)
  saveApi(@Body() body: RateApiDto, @CurrentUser() user: AuthPrincipal) {
    return this.rateApi.save(body, user);
  }

  @Put('rate/mode')
  @UseGuards(SuperAdminGuard)
  setMode(@Body() body: RateModeDto, @CurrentUser() user: AuthPrincipal) {
    return this.rateApi.setMode(body, user);
  }

  @Post('rate/check-now')
  @HttpCode(200)
  @UseGuards(SuperAdminGuard)
  checkNow(@CurrentUser() user: AuthPrincipal) {
    return this.rateApi.check(user);
  }

  @Post('rate/approve/:id')
  @HttpCode(200)
  @UseGuards(SuperAdminGuard)
  approve(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthPrincipal) {
    return this.rateApi.decide(id, 'approve', user);
  }

  @Post('rate/refuse/:id')
  @HttpCode(200)
  @UseGuards(SuperAdminGuard)
  refuse(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthPrincipal) {
    return this.rateApi.decide(id, 'refuse', user);
  }
}

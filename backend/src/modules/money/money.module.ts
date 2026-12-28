import { Module } from '@nestjs/common';

import { AuditModule } from '../../common/audit/audit.module';
import { CryptoModule } from '../../common/crypto/crypto.module';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { FxRatesService } from './fx-rates.service';
import { MoneyController } from './money.controller';
import { OrderCurrencySwitchService } from './order-currency-switch.service';
import { ClientOrderCurrencyController, OrderCurrencyController } from './order-currency.controller';
import { RateApiScheduler } from './rate-api.scheduler';
import { RateApiService } from './rate-api.service';

/** D-161: the exchange rate and the currency of new orders. */
@Module({
  imports: [PrismaModule, AuditModule, CryptoModule],
  controllers: [MoneyController, OrderCurrencyController, ClientOrderCurrencyController],
  providers: [FxRatesService, RateApiService, RateApiScheduler, OrderCurrencySwitchService],
  exports: [FxRatesService, OrderCurrencySwitchService],
})
export class MoneyModule {}

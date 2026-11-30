import { Module } from '@nestjs/common';

import { CompanyAccessModule } from '../../common/company-access/company-access.module';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { ShippingModule } from '../shipping/shipping.module';
import { ClientSettlementsController } from './client-settlements.controller';
import { ClientSettlementsService } from './client-settlements.service';
import { SettlementsAccessGuard, SettlementsController } from './settlements.controller';
import { SettlementsService } from './settlements.service';

@Module({
  imports: [PrismaModule, CompanyAccessModule, ShippingModule],
  controllers: [SettlementsController, ClientSettlementsController],
  providers: [SettlementsService, ClientSettlementsService, SettlementsAccessGuard],
  exports: [SettlementsService, ClientSettlementsService],
})
export class SettlementsModule {}

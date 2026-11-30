import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';

import { AuthGroup } from '../../common/auth/auth-groups';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { Roles } from '../../common/auth/roles.decorator';
import { RolesGuard } from '../../common/auth/roles.guard';
import { AdjustOrderShippingFeeDto, CorrectCarrierCostDto } from './dto/shipping-fee.dto';
import { CarrierCostService } from './carrier-cost.service';
import { ShippingFeeService } from './shipping-fee.service';

/**
 * Money corrections on shipping: the client fee on one order and the carrier cost of one shipment.
 * The services allow changes for Super Admin and Finance only and require a reason.
 */
@Controller('shipping/finance')
@UseGuards(RolesGuard)
@Roles(AuthGroup.ADMIN)
export class ShippingFinanceController {
  constructor(
    private readonly fees: ShippingFeeService,
    private readonly carrierCost: CarrierCostService,
  ) {}

  @Get('orders/:omsOrderId/shipping-fee-history')
  feeHistory(@Param('omsOrderId', ParseUUIDPipe) omsOrderId: string) {
    return this.fees.orderFeeHistory(omsOrderId);
  }

  @Post('orders/:omsOrderId/shipping-fee')
  adjustFee(
    @CurrentUser() user: AuthPrincipal,
    @Param('omsOrderId', ParseUUIDPipe) omsOrderId: string,
    @Body() dto: AdjustOrderShippingFeeDto,
  ) {
    return this.fees.adjustOrderFee(user, omsOrderId, dto);
  }

  @Post('shipments/:shipmentId/carrier-cost')
  correctCarrierCost(
    @CurrentUser() user: AuthPrincipal,
    @Param('shipmentId', ParseUUIDPipe) shipmentId: string,
    @Body() dto: CorrectCarrierCostDto,
  ) {
    return this.carrierCost.correctManually(user, shipmentId, dto);
  }
}

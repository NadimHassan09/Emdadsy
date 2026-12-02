import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';

import { CreateClientOmsOrderDto } from '../../modules/client-portal/oms/dto/create-client-oms-order.dto';
import { CreateOmsOrderDto, UpdateOmsOrderDto } from '../../modules/oms/dto/oms-order.dto';
import { UpdateShippingDetailsDto } from '../../modules/outbound/dto/update-shipping-details.dto';
import { USD_ONLY_MESSAGE } from './usd-only';

const currencyErrors = (cls: new () => object, currency: unknown) =>
  validateSync(plainToInstance(cls, { currency }) as object)
    .filter((e) => e.property === 'currency')
    .flatMap((e) => Object.values(e.constraints ?? {}));

describe('FIN-0004 USD only with the trader', () => {
  const dtos = [CreateOmsOrderDto, UpdateOmsOrderDto, CreateClientOmsOrderDto, UpdateShippingDetailsDto];
  it('FIN-0004 orders in another currency are refused with a clear message', () => {
    for (const cls of dtos) {
      for (const c of ['SYP', 'EUR', 'syp_new']) expect(currencyErrors(cls, c)).toEqual([USD_ONLY_MESSAGE]);
    }
  });
  it('FIN-0004 USD in any letter case, or no currency, is accepted', () => {
    for (const cls of dtos) {
      for (const c of ['USD', 'usd', ' Usd ', undefined, '']) expect(currencyErrors(cls, c)).toEqual([]);
    }
  });
});

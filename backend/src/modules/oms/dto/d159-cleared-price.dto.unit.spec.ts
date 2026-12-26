/** D-159: a cleared price is sent as null; it must reach the service as null, never as 0 or "not sent". */
import { APP_VALIDATION_OPTIONS, AppValidationPipe } from '../../../common/validation/app-validation-pipe';
import { UpdateClientOmsOrderDto } from '../../client-portal/oms/dto/update-client-oms-order.dto';
import { UpdateOmsOrderDto } from './oms-order.dto';

const line = { productId: '11111111-1111-4111-8111-111111111111', requestedQuantity: 2 };

describe('D-159 the price of an edited line', () => {
  for (const metatype of [UpdateOmsOrderDto, UpdateClientOmsOrderDto]) {
    const parse = async (l: object) =>
      (await new AppValidationPipe(APP_VALIDATION_OPTIONS).transform({ lines: [l] }, { type: 'body', metatype })).lines[0];

    it(`${metatype.name}: null stays null, a missing price stays missing, a number is kept`, async () => {
      expect((await parse({ ...line, unitPrice: null })).unitPrice).toBeNull();
      expect((await parse(line)).unitPrice).toBeUndefined();
      expect((await parse({ ...line, unitPrice: 10 })).unitPrice).toBe(10);
    });
  }
});

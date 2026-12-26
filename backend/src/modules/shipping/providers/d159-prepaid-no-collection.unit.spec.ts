/**
 * D-159: a prepaid order goes to every shipping company as "collect nothing from the buyer".
 * The shipping service sends codAmount 0 for every order that is not COD; these checks fix what each
 * company then receives. The Sila body is checked in sila-sy.adapter.unit.spec.
 */
import type { ShippingCreateShipmentInput } from '../shipping-provider.interface';
import { mapCreateShipmentPayload as babel } from './babel-express/babel-shipment.mapper';
import { mapCreateOrderParams as joud } from './delivery-joud/delivery-joud.mapper';
import { mapCreateShipmentPayload as fatih } from './fatih-cargo/fatih-cargo.mapper';
import { mapCreateShipmentPayload as sena } from './sena-express/sena-express.mapper';

const party = {
  name: 'Omar', phoneCountry: '963', phoneLocal: '944000000', address: 'Damascus, Mazzeh, street 4',
  city: 'Damascus', lat: 33.5, lng: 36.3, neighbourhoodId: 10,
};
const prepaid = {
  reference: 'OMS-1', pickup: party, receiver: party, neighbourhoodId: 10, packageType: 'box', weightKg: 1,
  contents: 'goods', deliveryType: 'address', pickupType: 'address', payer: 'sender', codAmount: 0, currency: 'USD',
} as unknown as ShippingCreateShipmentInput;

describe('D-159 a prepaid shipment collects nothing', () => {
  it('Babel: COD amount 0', () => {
    expect(JSON.stringify(babel(prepaid))).toContain('"cod":{"amount":0,"currency":"USD"}');
  });
  it('Fatih: no COD at all', () => {
    expect(fatih(prepaid, 690, 13, 6, 5)).not.toHaveProperty('cod');
  });
  it('Joud: cost 0 and marked paid', () => {
    expect(joud(prepaid, 'Damascus', '1')).toMatchObject({ cost: 0, paid: true });
  });
  it('Sena: COD amount 0, no currency, no item price', () => {
    const body = sena(prepaid, 2);
    expect(body.cod_amount).toBe(0);
    expect(body.currency).toBeUndefined();
    expect(body.items.every((i) => i.price === 0)).toBe(true);
  });
});

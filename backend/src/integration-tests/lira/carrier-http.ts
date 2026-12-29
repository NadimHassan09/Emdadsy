/** The real carrier adapters over a connection that answers like the carrier and never leaves this process. */
import { BabelExpressAdapter } from '../../modules/shipping/providers/babel-express/babel-express.adapter';
import { DeliveryJoudAdapter } from '../../modules/shipping/providers/delivery-joud/delivery-joud.adapter';
import { FatihCargoAdapter } from '../../modules/shipping/providers/fatih-cargo/fatih-cargo.adapter';
import { SilaSyAdapter } from '../../modules/shipping/providers/sila-sy/sila-sy.adapter';
import type { ShippingCreateShipmentInput } from '../../modules/shipping/shipping-provider.interface';

export const TARABUT = 'fd4f088d-243b-4582-bb72-bb97c69b589c';

/** `lira`: this courier's price when it is asked in lira. Without one it answers in dollars whatever it is asked. */
export type Courier = { id: string; name: string; lira?: number };

/** Answers every call like the carrier would, and keeps what was sent. */
export function recordingHttp(courier: Courier = { id: TARABUT, name: 'TARABUT' }) {
  const sent: Array<{ path: string; body: unknown }> = [];
  const answer = (path: string, body?: unknown) => {
    if (path === 'calculatePrice') return { status: 'success', price: 480, details: {} };
    if (path === 'findNeighbourhoodByCoordinates') return { neighbourhood: { id: 6 } };
    if (path === 'createShipment') return { status: 'success', shipment: { awb: 'B1' }, awb: 'B1' };
    if (path === 'cargos/quote') {
      const inLira = courier.lira && (body as { currency?: string }).currency === 'SYP';
      const price = inLira ? { price: courier.lira, delivery_fee: courier.lira, currency: 'SYP' } : { price: 3.5, delivery_fee: 3.5, currency: 'USD' };
      return { data: { couriers: [{ courier_id: courier.id, courier_name: courier.name, name: courier.name, ...price }] } };
    }
    if (path === 'cargos') return { data: { id: 'S1', tracking_token: 'S1', barcode: 'S1' } };
    if (path === 'shipments') return { data: { id: 9, tracking_number: 'F1' } };
    if (path === 'create_order') return { result: { Sequence: '3960000001', barcode: '3960000001' } };
    if (path === 'get_areas' || path === 'areas') return { result: [{ id: 7, name: 'دمشق', delivery_fee: 25 }] };
    return { data: [{ id: 7, name: 'دمشق', city_name: 'دمشق' }], result: [{ id: 7, name: 'دمشق' }] };
  };
  const post = async (path: string, _c: unknown, body: unknown) => { sent.push({ path, body }); return answer(path, body); };
  return { sent, http: { post, get: async (path: string) => answer(path), call: async (path: string, c: unknown, body: unknown) => post(path, c, body) } as never };
}

export const ADAPTERS = {
  BABEL_EXPRESS: [BabelExpressAdapter, 'BABEL_EXPRESS:address'],
  SILA_SY: [SilaSyAdapter, `SILA_SY:${TARABUT}:7`],
  DELIVERY_JOUD: [DeliveryJoudAdapter, 'DELIVERY_JOUD:7'],
  FATIH_CARGO: [FatihCargoAdapter, 'FATIH_CARGO:7'],
} as const;

export async function requestsOf(code: keyof typeof ADAPTERS, over: Partial<ShippingCreateShipmentInput>) {
  const [Adapter, serviceId] = ADAPTERS[code];
  const { sent, http } = recordingHttp();
  await new Adapter(http).createShipment({ username: 'sila_live_test', password: 'x' }, {
    reference: 'OMS-1', serviceId, packageType: 'box', weightKg: 2, parts: [{ weight: 2 }], contents: 'Goods', deliveryType: 'address', pickupType: 'address',
    payer: 'sender', codAmount: 45.5, currency: 'USD', carrierShippingFee: 3.5,
    pickup: { name: 'Emdad', phoneCountry: '963', phoneLocal: '944000000', address: 'Warehouse street 1', neighbourhoodId: 5, governorate: 'دمشق', city: 'دمشق', neighborhood: 'المزة' },
    receiver: { name: 'Test', phoneCountry: '963', phoneLocal: '944123456', address: 'Damascus, Abu Rummaneh 5', lat: 33.5, lng: 36.3, neighbourhoodId: 6, governorate: 'دمشق', city: 'دمشق', neighborhood: 'أبو رمانة' },
    ...over,
  } as ShippingCreateShipmentInput);
  return sent;
}

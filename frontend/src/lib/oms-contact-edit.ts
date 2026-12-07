/**
 * Recipient name and phone can be edited after shipping (D-133). Pure helpers shared by the full edit
 * form and the limited edit window, so both send the same patch and show the same carrier warning.
 */

export const MSG_CARRIER_NOT_UPDATED_EN =
  "This change is saved in EMDAD only. The carrier is not updated: call the carrier or change it on the carrier's website.";
export const MSG_CARRIER_NOT_UPDATED_AR =
  'سيُحفظ هذا التعديل في إمداد فقط ولن يصل إلى شركة الشحن. اتصل بشركة الشحن أو عدّل البيانات من موقعها.';

type ShipmentFacts = {
  trackingNumber?: string | null;
  linkedOutboundOrder?: { hasCarrierShipment?: boolean; trackingNumber?: string | null } | null;
  editRules?: { hasActiveShipment?: boolean } | null;
};

/** The order already has a carrier shipment (a tracking number or an active carrier shipment). */
export function orderHasCarrierShipment(order: ShipmentFacts | null | undefined): boolean {
  if (!order) return false;
  return Boolean(
    order.linkedOutboundOrder?.hasCarrierShipment ||
      order.linkedOutboundOrder?.trackingNumber?.trim() ||
      order.trackingNumber?.trim() ||
      order.editRules?.hasActiveShipment,
  );
}

type StoredOrder = {
  recipientName?: string | null;
  recipientPhone?: string | null;
  shippingPhoneCountry?: string | null;
  shippingReceiverLat?: string | number | null;
  shippingReceiverLng?: string | number | null;
};

const same = (a: unknown, b: unknown) => String(a ?? '').trim() === String(b ?? '').trim();
const sameNumber = (a: unknown, b: unknown) => {
  const x = String(a ?? '').trim();
  const y = String(b ?? '').trim();
  if (x === '' || y === '') return x === y;
  return Number(x) === Number(y);
};

/** Which of the two contact fields really changed against the stored order. */
export function contactChanges(
  initial: StoredOrder,
  typed: { recipientName: string; recipientPhoneE164: string },
): { nameChanged: boolean; phoneChanged: boolean } {
  return {
    nameChanged: !same(typed.recipientName, initial.recipientName),
    phoneChanged: typed.recipientPhoneE164 !== '' && !same(typed.recipientPhoneE164, initial.recipientPhone),
  };
}

/** The carrier cannot be told about the change: warn before saving (only with a carrier shipment). */
export function showCarrierNotUpdatedWarning(
  order: ShipmentFacts | null | undefined,
  changes: { nameChanged: boolean; phoneChanged: boolean },
): boolean {
  return orderHasCarrierShipment(order) && (changes.nameChanged || changes.phoneChanged);
}

/**
 * The shipping keys of the edit request. A key is sent only when its value really changed, so a name-only
 * or phone-only edit never trips the shipping lock. The phone country travels with a changed phone.
 */
export function shippingKeysForUpdate(
  initial: StoredOrder,
  typed: { phoneCountryIso: string; phoneChanged: boolean; lat: string; lng: string },
): { shippingPhoneCountry?: string; shippingReceiverLat?: number; shippingReceiverLng?: number } {
  const out: { shippingPhoneCountry?: string; shippingReceiverLat?: number; shippingReceiverLng?: number } = {};
  if (typed.phoneCountryIso && (typed.phoneChanged || !same(typed.phoneCountryIso, initial.shippingPhoneCountry))) {
    out.shippingPhoneCountry = typed.phoneCountryIso;
  }
  if (typed.lat.trim() && !sameNumber(typed.lat, initial.shippingReceiverLat)) {
    out.shippingReceiverLat = Number(typed.lat);
  }
  if (typed.lng.trim() && !sameNumber(typed.lng, initial.shippingReceiverLng)) {
    out.shippingReceiverLng = Number(typed.lng);
  }
  return out;
}

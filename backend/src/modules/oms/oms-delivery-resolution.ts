import { bboxCentroid } from '../shipping/geo-polygon.util';
import { ShippingGeoService } from '../shipping/shipping-geo.service';
import { AddressResolveService } from '../shipping/address-resolve.service';
import { resolveSyriaAddress } from '../client-portal/external-api/syria-address';

const internalResolver = new AddressResolveService();

export type OmsDeliveryResolution = {
  complete: boolean;
  reasons: Record<string, string>;
  city: string | null;
  district: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  lat: number | null;
  lng: number | null;
};

/**
 * D-156: is this address deliverable? The same yes / no as `resolveOmsDeliveryLocation`, but our own location list is
 * asked first, so the import preview does not wait for the map search (1.1 s or more for each address). Null when
 * our list does not know it: the full check decides then.
 */
export function checkOmsDeliveryLocationLocally(input: {
  governorate?: string | null;
  city?: string | null;
  neighborhood?: string | null;
  street?: string | null;
}): OmsDeliveryResolution | null {
  const address = resolveSyriaAddress({
    governorate: input.governorate ?? undefined,
    city: input.city ?? undefined,
    neighborhood: input.neighborhood ?? undefined,
    street: input.street ?? undefined,
  });
  if (!address.ok) return null;
  const internal = internalResolver.resolveFromAddress({
    governorate: address.value.governorate,
    cityRegion: address.value.city,
    townNeighborhood: address.value.neighborhood,
  });
  if (!internal.found) return null;
  return {
    complete: true,
    reasons: {},
    city: address.value.governorate,
    district: address.value.city,
    addressLine1: address.value.neighborhood,
    addressLine2: address.value.street,
    lat: internal.lat,
    lng: internal.lng,
  };
}

export async function resolveOmsDeliveryLocation(
  geo: ShippingGeoService,
  input: {
    governorate?: string | null;
    city?: string | null;
    neighborhood?: string | null;
    street?: string | null;
  },
): Promise<OmsDeliveryResolution> {
  const address = resolveSyriaAddress({
    governorate: input.governorate ?? undefined,
    city: input.city ?? undefined,
    neighborhood: input.neighborhood ?? undefined,
    street: input.street ?? undefined,
  });
  if (!address.ok) {
    return {
      complete: false,
      reasons: address.fields,
      city: input.governorate?.trim() || null,
      district: input.city?.trim() || null,
      addressLine1: input.neighborhood?.trim() || null,
      addressLine2: input.street?.trim() || null,
      lat: null,
      lng: null,
    };
  }

  const boundary = await geo.lookupBoundary({
    governorate: address.value.governorate,
    city: address.value.city,
    neighborhood: address.value.neighborhood,
  });

  if (boundary) {
    let point = bboxCentroid(boundary.bbox);
    if (!geo.containsPoint(boundary, point)) {
      point = {
        lat: boundary.bbox.south + (boundary.bbox.north - boundary.bbox.south) * 0.35,
        lng: boundary.bbox.west + (boundary.bbox.east - boundary.bbox.west) * 0.5,
      };
    }
    if (geo.containsPoint(boundary, point)) {
      return {
        complete: true,
        reasons: {},
        city: address.value.governorate,
        district: address.value.city,
        addressLine1: address.value.neighborhood,
        addressLine2: address.value.street,
        lat: point.lat,
        lng: point.lng,
      };
    }
  }

  // Fallback to internal location index (AddressResolveService)
  const internal = internalResolver.resolveFromAddress({
    governorate: address.value.governorate,
    cityRegion: address.value.city,
    townNeighborhood: address.value.neighborhood,
  });

  if (internal.found) {
    return {
      complete: true,
      reasons: {},
      city: address.value.governorate,
      district: address.value.city,
      addressLine1: address.value.neighborhood,
      addressLine2: address.value.street,
      lat: internal.lat,
      lng: internal.lng,
    };
  }

  return {
    complete: false,
    reasons: {
      address:
        'Could not geocode this governorate/city. Shipping/Delivery information is incomplete.',
    },
    city: address.value.governorate,
    district: address.value.city,
    addressLine1: address.value.neighborhood,
    addressLine2: address.value.street,
    lat: null,
    lng: null,
  };
}

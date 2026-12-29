import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { ClientPrincipal } from '../../../common/auth/client-principal.types';
import { shownCode } from '../../../common/money/currency-totals';
import { isWholeLira, outsideCode, parseOrderCurrency, type OrderCurrency } from '../../../common/money/order-currency';
import { withShopFees } from '../../../common/money/shipping-fee-view';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { calendarTodayYmdServerLocal } from '../../../common/utils/order-planning-date';
import { bboxCentroid } from '../../shipping/geo-polygon.util';
import { ShippingGeoService } from '../../shipping/shipping-geo.service';
import { AddressResolveService } from '../../shipping/address-resolve.service';
import { ClientOmsOrdersService } from '../oms/client-oms-orders.service';
import { ListClientOmsOrdersQueryDto } from '../oms/dto/list-client-oms-orders-query.dto';
import {
  parseImportMdYDate,
  validateImportCountryCode,
  validateImportOrderNumber,
  validateImportRecipientName,
  validateImportRecipientPhone,
} from '../order-import/oms-client-import.validation';
import { explainRecipientPhoneRefusal } from './api-phone-explain';
import { ApiOrderProblems, apiFieldsOf, throwApiValidation } from './api-validation';
import { ExternalCreateOmsOrderDto } from './dto/external-create-oms-order.dto';
import {
  isUuidLike,
  publicOmsOrder,
  publicOmsOrderListItem,
} from './public-order.serialize';
import { resolveSyriaAddress } from './syria-address';

function parseApiShipDate(raw: string): { ok: true; ymd: string } | { ok: false; message: string } {
  const t = raw.trim();
  const iso = /^(\d{4}-\d{2}-\d{2})$/.exec(t);
  if (iso) {
    const ymd = iso[1]!;
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(Date.UTC(y!, m! - 1, d!));
    if (
      dt.getUTCFullYear() !== y ||
      dt.getUTCMonth() !== m! - 1 ||
      dt.getUTCDate() !== d
    ) {
      return { ok: false, message: 'requiredShipDate is not a valid calendar date.' };
    }
    return { ok: true, ymd };
  }
  return parseImportMdYDate(t, 'requiredShipDate');
}

const internalResolver = new AddressResolveService();

const SEND: Record<OrderCurrency, string> = {
  SYP_NEW: 'New orders are in new Syrian pounds. Send "currency": "SYP" with every order, and unitPrice in new Syrian pounds (a whole number).',
  USD: 'New orders are in US dollars. Send "currency": "USD", or leave currency out, and unitPrice in US dollars.',
};

/** D-167: why this currency cannot be used now, or null. In lira an order must name it: 45 dollars must never become 45 lira. */
function apiCurrencyProblem(given: unknown, current: OrderCurrency): string | null {
  const empty = given === undefined || given === null || (typeof given === 'string' && given.trim() === '');
  if (empty) return current === 'USD' ? null : `currency is missing. ${SEND[current]}`;
  if (parseOrderCurrency(given) === current) return null;
  return `currency ${JSON.stringify(given).slice(0, 20)} cannot be used. ${SEND[current]}`;
}

/**
 * What a shop reads (D-167): the currency by its outside code. The shipping fee of a lira order is kept in dollars, so
 * it is left empty here until the serializer gives it in lira with its state.
 */
function shopAnswer<T extends { currency: string | null; shippingFee?: string | null }>(view: T): T {
  if (!view.currency) return view;
  const hideFee = view.currency === 'SYP_NEW' && 'shippingFee' in view && !('shippingFeeState' in view);
  return { ...view, currency: shownCode(view.currency), ...(hideFee ? { shippingFee: null } : {}) };
}

@Injectable()
export class ExternalOmsService {
  constructor(
    private readonly oms: ClientOmsOrdersService,
    private readonly geo: ShippingGeoService,
    private readonly prisma?: PrismaService,
  ) {}

  /** D-181: a lira order says its shipping fee in lira, with its state. */
  private async shopOrder(order: Parameters<typeof publicOmsOrder>[0]) {
    const [shown] = await withShopFees(this.prisma, [order]);
    return shopAnswer(publicOmsOrder(shown));
  }

  async create(client: ClientPrincipal, dto: ExternalCreateOmsOrderDto) {
    const orderNumberResult = validateImportOrderNumber(dto.externalOrderId);
    if (!orderNumberResult.ok) {
      throwApiValidation('Order payload is invalid.', {
        externalOrderId: orderNumberResult.message,
      });
    }
    const externalOrderId = orderNumberResult.value;

    const existing = await this.oms.findByExternalReference(client, externalOrderId);
    if (existing) {
      const order = await this.oms.findOne(client, existing.id);
      return { ...(await this.shopOrder(order)), idempotentReplay: true };
    }

    // D-148: collect every problem of the order and refuse once, naming each field and its fix.
    const problems = new ApiOrderProblems();

    const currency = await this.oms.newOrderCurrency();
    const currencyProblem = apiCurrencyProblem(dto.currency, currency);
    if (currencyProblem) problems.invalid('currency', currencyProblem);

    const shipDate = parseApiShipDate(dto.requiredShipDate);
    if (!shipDate.ok) {
      problems.invalid('requiredShipDate', shipDate.message);
    } else if (shipDate.ymd < calendarTodayYmdServerLocal()) {
      problems.invalid(
        'requiredShipDate',
        `requiredShipDate cannot be before today (the server's date today is ${calendarTodayYmdServerLocal()}). Send today's date or a later one.`,
      );
    }

    const nameResult = validateImportRecipientName(dto.recipientName);
    if (!nameResult.ok) {
      problems.invalid(
        'recipientName',
        `${nameResult.message} Remove digits, symbols and emoji from recipientName.`,
      );
    }

    const countryResult = validateImportCountryCode(dto.countryCode);
    if (!countryResult.ok) {
      problems.invalid('countryCode', countryResult.message);
    }

    const phoneResult = countryResult.ok
      ? validateImportRecipientPhone(dto.recipientPhone, countryResult.iso)
      : null;
    if (phoneResult && !phoneResult.ok && countryResult.ok) {
      problems.invalid(
        'recipientPhone',
        explainRecipientPhoneRefusal(dto.recipientPhone, countryResult.iso, countryResult.callingCode),
      );
    }

    // M2-08: address.street is optional.
    let address: ReturnType<typeof resolveSyriaAddress> | null = null;
    if (!dto.address?.neighborhood?.trim()) {
      problems.missing('address.neighborhood', 'Neighborhood is required.');
    } else {
      address = resolveSyriaAddress({
        governorate: dto.address.governorate,
        city: dto.address.city,
        neighborhood: dto.address.neighborhood,
        street: dto.address.street ?? undefined,
      });
      if (!address.ok) {
        for (const [field, message] of Object.entries(address.fields)) problems.address(field, message);
      } else if (!address.value.neighborhood?.trim()) {
        problems.missing(
          'address.neighborhood',
          'Neighborhood is required and must match the Client Portal address list (Arabic).',
        );
      }
    }

    const seenSkus = new Set<string>();
    dto.lines.forEach((line, index) => {
      const skuKey = line.sku.trim().toUpperCase();
      if (seenSkus.has(skuKey)) {
        problems.invalid(
          'sku',
          `Duplicate SKU "${line.sku}" in the same order (line ${index + 1}). Each product can only appear once: add the quantities into one line.`,
        );
      }
      seenSkus.add(skuKey);
      // D-159: a prepaid order has no amount, so its price may be left out.
      const price = line.unitPrice;
      if (price == null ? dto.paymentMethod !== 'PREPAID' : !Number.isInteger(price) || price < 0) {
        problems.missing(
          'unitPrice',
          `Unit price is required and must be a whole number ≥ 0 (line ${index + 1}, SKU "${line.sku}").`,
        );
      } else if (currency === 'SYP_NEW' && price != null) {
        const total = new Prisma.Decimal(price).times(line.quantity);
        if (!isWholeLira(total)) {
          problems.invalid(
            'unitPrice',
            `quantity x unitPrice is ${total.toString()} (line ${index + 1}, SKU "${line.sku}"), and amounts in SYP are whole numbers. Change the price or the quantity.`,
          );
        }
      }
    });

    let products: Map<string, string> | null = null;
    try {
      products = await this.oms.resolveSkus(
        client.companyId,
        dto.lines.map((l) => l.sku),
      );
    } catch (err) {
      const fields = apiFieldsOf(err);
      if (!fields) throw err;
      for (const [field, message] of Object.entries(fields)) {
        problems.invalid(
          field,
          `${message}. Use the SKU exactly as it appears on the product in the Client Portal (Products page).`,
        );
      }
    }

    problems.throwIfAny();
    if (!address || !address.ok || !products || !phoneResult?.ok || !nameResult.ok || !shipDate.ok) {
      // Unreachable: every failure above was recorded and thrown.
      throwApiValidation('Order payload is invalid.');
    }

    const coords = await this.resolveCoordinates({
      governorate: address.value.governorate,
      city: address.value.city,
      neighborhood: address.value.neighborhood,
    });

    try {
      const created = await this.oms.createFromApi(client, {
        requiredShipDate: shipDate.ymd,
        recipientName: nameResult.value,
        recipientPhone: phoneResult.e164,
        shippingPhoneCountry: phoneResult.shippingPhoneCountry,
        city: address.value.governorate,
        district: address.value.city,
        addressLine1: address.value.neighborhood!,
        addressLine2: address.value.street ?? undefined,
        notes: dto.notes,
        storeChannel: dto.storeChannel,
        paymentMethod: dto.paymentMethod,
        currency: outsideCode(currency),
        externalReference: externalOrderId,
        clientReference: externalOrderId,
        shippingReceiverLat: coords.lat,
        shippingReceiverLng: coords.lng,
        lines: dto.lines.map((l) => ({
          productId: products!.get(l.sku.trim().toUpperCase())!,
          requestedQuantity: l.quantity,
          unitPrice: l.unitPrice ?? undefined,
        })),
      });
      // Creation initial status aligns with Manual and Import: waiting_for_confirmation.
      return { ...(await this.shopOrder(created)), idempotentReplay: false };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const again = await this.oms.findByExternalReference(client, externalOrderId);
        if (again) {
          const order = await this.oms.findOne(client, again.id);
          return { ...(await this.shopOrder(order)), idempotentReplay: true };
        }
      }
      // The switch moved between our check and the save.
      if (err instanceof BadRequestException && (err.getResponse() as { code?: string }).code === 'ORDER_CURRENCY_CHANGED') {
        problems.invalid('currency', SEND[await this.oms.newOrderCurrency()]);
        problems.throwIfAny();
      }
      throw err;
    }
  }

  async list(client: ClientPrincipal, query: ListClientOmsOrdersQueryDto) {
    const page = await this.oms.list(client, query);
    const items = await withShopFees(this.prisma, page.items);
    return {
      items: items.map((row) => shopAnswer(publicOmsOrderListItem(row as never))),
      total: page.total,
      limit: page.limit,
      offset: page.offset,
    };
  }

  async findOne(client: ClientPrincipal, id: string) {
    const order = await this.oms.findOne(client, id);
    return this.shopOrder(order);
  }

  async findByExternalOrderId(client: ClientPrincipal, externalOrderId: string) {
    const existing = await this.oms.findByExternalReference(client, externalOrderId.trim());
    if (!existing) return null;
    const order = await this.oms.findOne(client, existing.id);
    return this.shopOrder(order);
  }

  async findByOrderNumber(client: ClientPrincipal, orderNumber: string) {
    const existing = await this.oms.findByOrderNumber(client, orderNumber.trim());
    if (!existing) return null;
    const order = await this.oms.findOne(client, existing.id);
    return this.shopOrder(order);
  }

  /** Single-mode lookup: UUID id, portal orderNumber, or externalOrderId. */
  async findOneByLookup(
    client: ClientPrincipal,
    lookup: { idOrNumber?: string; orderNumber?: string; externalOrderId?: string },
  ) {
    const orderNumber = lookup.orderNumber?.trim() || undefined;
    const externalOrderId = lookup.externalOrderId?.trim() || undefined;
    const idOrNumber = lookup.idOrNumber?.trim() || undefined;

    if (idOrNumber && isUuidLike(idOrNumber)) {
      try {
        return await this.findOne(client, idOrNumber);
      } catch (err) {
        if (!(err instanceof NotFoundException)) throw err;
      }
    }

    const numberKey = orderNumber || (idOrNumber && !isUuidLike(idOrNumber) ? idOrNumber : undefined);
    if (numberKey) {
      const byNumber = await this.findByOrderNumber(client, numberKey);
      if (byNumber) return byNumber;
    }

    if (externalOrderId) {
      const byExt = await this.findByExternalOrderId(client, externalOrderId);
      if (byExt) return byExt;
    }

    if (idOrNumber && !isUuidLike(idOrNumber) && !orderNumber) {
      const byExt = await this.findByExternalOrderId(client, idOrNumber);
      if (byExt) return byExt;
    }

    return null;
  }

  private async resolveCoordinates(address: {
    governorate: string;
    city: string;
    neighborhood: string | null;
  }) {
    const boundary = await this.geo.lookupBoundary({
      governorate: address.governorate,
      city: address.city,
      neighborhood: address.neighborhood,
    });
    if (boundary) {
      let point = bboxCentroid(boundary.bbox);
      if (!this.geo.containsPoint(boundary, point)) {
        point = {
          lat: boundary.bbox.south + (boundary.bbox.north - boundary.bbox.south) * 0.35,
          lng: boundary.bbox.west + (boundary.bbox.east - boundary.bbox.west) * 0.5,
        };
      }
      if (this.geo.containsPoint(boundary, point)) {
        return point;
      }
    }

    const internal = internalResolver.resolveFromAddress({
      governorate: address.governorate,
      cityRegion: address.city,
      townNeighborhood: address.neighborhood,
    });
    if (internal.found) {
      return { lat: internal.lat, lng: internal.lng };
    }

    throwApiValidation('The delivery address could not be resolved to map coordinates.', {
      address: 'Could not geocode this governorate/city. Check the spelling and try again.',
    });
  }
}

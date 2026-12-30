import { carrierConstraintViolation } from './carrier-constraints';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import {
  CarrierShipmentStatus,
  Prisma,
  ShippingMethod,
  ShippingProviderConnectionStatus,
} from '@prisma/client';

import { effectivePaymentMethod } from '../../common/finance/order-payment';
import { isSyrianPound, wireCurrencyCode } from '../../common/money/currency';
import { parseOrderCurrency, storedCurrency } from '../../common/money/order-currency';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { composeDestinationAddress } from '../oms/oms-order.mapper';
import { BabelAddressAdapter } from './providers/babel-express/babel-address.adapter';
import { AddressResolveService } from './address-resolve.service';
import { carrierPriceCurrency, carrierSypUnit } from './carrier-currency';
import { assertCollectionChoice, convertCodCollection } from './cod-collection';
import { FX_SOURCE_NONE, type FxRateSnapshot } from './currency-conversion';
import { ShippingFxService } from './shipping-fx.service';
import { BabelApiError } from './providers/babel-express/babel-express.http-client';
import { parsePhoneForBabel } from './providers/babel-express/babel-shipment.mapper';
import {
  BABEL_EXPRESS_CODE,
  DELIVERY_JOUD_CODE,
  FATIH_CARGO_CODE,
  SILA_SY_CODE,
  ShippingProviderRegistry,
} from './shipping-provider.registry';
import { isRetiredCarrier, RETIRED_CARRIER_MESSAGE } from './shipping.constants';
import {
  displayNameForProviderCode,
  normalizeCourierDisplayName,
  resolveShippingCarrierName,
  serviceIdBelongsToProvider,
} from './shipping-carrier-resolver';
import { mergeShipmentRawMeta } from './providers/sila-sy/sila-meta.util';
import { SilaSyApiError } from './providers/sila-sy/sila-sy.http-client';
import { assertCarrierShippingReady, type ShippingConfigFields } from './shipping-config.util';
import {
  classifyShippingError,
  codRefusalFailure,
  mayCreateShipment,
  packShippingError,
  phoneTail,
  shippingFailureFields,
  type ShippingFailure,
} from './shipping-error';
import { preflightCarrierShipment } from './shipping-preflight';
import type { QuoteShippingRatesDto } from './dto/quote-shipping-rates.dto';
import { ShippingGeoService, type AreaBoundary } from './shipping-geo.service';
import type {
  ShippingParty,
  ShippingProvider,
  ShippingQuoteInput,
  ShippingQuoteResult,
} from './shipping-provider.interface';
import { CodRefusedError, codForCarrier, feeInCodCurrency, mayCollectLira, type WireCod } from './carrier-money';
import { resolveCollectionForService } from './provider-cod';
import { recordShipmentQuoteAndInitialFee } from './carrier-cost.store';
import {
  annotateRateQuotes,
  type ShippingRateError,
  type ShippingRateQuote,
} from './shipping-rate.util';
import {
  babelPartsFromCartons,
  buildPhysicalShipmentParts,
  toBabelWeightParts,
} from './shipment-parts.util';
import { parseShippingCartons } from './shipping-cartons.types';
import {
  buildDestinationKey,
  isQuoteFingerprintFresh,
  type QuoteFingerprint,
} from './quote-freshness';

export type ShippingProviderAdminView = {
  code: string;
  name: string;
  enabled: boolean;
  status: 'disconnected' | 'connected';
  connected: boolean;
  usernameMasked: string | null;
  connectedBy: { id: string; email: string; fullName: string } | null;
  lastTestedAt: string | null;
  lastTestStatus: string | null;
  lastErrorSafe: string | null;
  webhookRegistered: boolean;
  supportsWebhooks: boolean;
  /** M1-01b (FIN-0220): the per-carrier "Webhook updates" switch. Off = webhooks stored, never applied. */
  webhooksEnabled: boolean;
  /** D-168: may this carrier collect a lira COD? The super admin's answer, else the built-in one. */
  liraCodAllowed: boolean;
};

function maskUsername(username: string | null | undefined): string | null {
  if (!username) return null;
  if (username.length <= 2) return '*'.repeat(username.length);
  return `${username.slice(0, 2)}${'*'.repeat(Math.min(8, username.length - 2))}`;
}

function safeErrorMessage(err: unknown): string {
  const raw =
    err instanceof BabelApiError
      ? err.message
      : err instanceof Error
        ? err.message
        : 'Shipping provider request failed.';
  const msg = raw.slice(0, 500);
  // Babel returns this opaque string for several causes; weight is the most common local mistake.
  if (/no neighbourhood id and no coordinates/i.test(msg)) {
    return 'The address needs a neighbourhood so this carrier can price it. Complete the neighbourhood and try again.';
  }
  if (/no shipping service available/i.test(msg)) {
    return `${msg} Usually the package weight is too high (use real kg, max ~200), or the pin is outside Babel coverage, or delivery/pickup type is wrong.`;
  }
  return msg;
}

function publicCarrierRateError(safe: string): string {
  const msg = safe.trim().slice(0, 500);
  if (/no shipping service available/i.test(msg)) {
    return 'This carrier does not currently serve this destination or shipment.';
  }
  if (
    msg &&
    !/unauthorized|password|credential|decrypt|token|secret/i.test(msg)
  ) {
    return msg;
  }
  return 'Unable to retrieve rates right now.';
}

function deliveryTypeLabel(type: string): string {
  if (type === 'hub') return 'Hub';
  if (type === 'address') return 'Address';
  return type;
}

function roundCoord(n: number): number {
  return Math.round(n * 1e5) / 1e5;
}

function confirmedServiceIdForProvider(
  providerCode: string,
  order: {
    shippingServiceId?: string | null;
    omsOrder?: { shippingServiceId?: string | null } | null;
  },
): string | null {
  const matching = [order.shippingServiceId, order.omsOrder?.shippingServiceId].find((value) =>
    serviceIdBelongsToProvider(value, providerCode),
  );
  if (matching) return matching || null;
  if (providerCode === BABEL_EXPRESS_CODE) return `${BABEL_EXPRESS_CODE}:address`;
  return null;
}

function confirmedCarrierDisplayName(params: {
  providerCode: string;
  providerName: string;
  serviceId: string | null;
  raw: unknown;
}): string {
  return (
    resolveShippingCarrierName({
      carrier: null,
      shippingProviderCode: params.providerCode,
      shippingServiceId: params.serviceId,
      outboundOrder: {
        carrier: null,
        shippingProviderCode: params.providerCode,
        shippingServiceId: params.serviceId,
        carrierShipments: [
          {
            status: 'created',
            supersededAt: null,
            providerCode: params.providerCode,
            rawResultMeta: params.raw as any,
          },
        ],
      },
    }) || (params.providerCode === BABEL_EXPRESS_CODE ? 'Babel Express' : params.providerName)
  );
}

function leftoverAwbCompatibleWithProvider(
  providerCode: string,
  leftoverCarrier: string | null | undefined,
): boolean {
  const leftover = leftoverCarrier?.trim() || '';
  if (!leftover) return true;
  const selectedDisplay = displayNameForProviderCode(providerCode);
  if (selectedDisplay) {
    return normalizeCourierDisplayName(leftover) === selectedDisplay;
  }
  if (providerCode === SILA_SY_CODE) {
    return !leftover.toLowerCase().includes('babel');
  }
  return true;
}

function confirmedCarrierIdentityPatch(params: {
  providerCode: string;
  providerName: string;
  serviceId: string | null;
  trackingNumber: string | null;
  raw: unknown;
}) {
  const carrier = confirmedCarrierDisplayName(params);
  return {
    carrier,
    trackingNumber: params.trackingNumber?.trim() || null,
    shippingProviderCode: params.providerCode,
    shippingServiceId: params.serviceId,
  };
}

export type QuoteDestinationRatesResult = {
  inSelectedArea: boolean | null;
  quotes: ShippingRateQuote[];
  errors: ShippingRateError[];
};

@Injectable()
export class ShippingService implements OnModuleInit {
  private readonly logger = new Logger(ShippingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly registry: ShippingProviderRegistry,
    private readonly realtime: RealtimeService,
    private readonly geo: ShippingGeoService,
    private readonly babelAddress: BabelAddressAdapter,
    private readonly addressResolve: AddressResolveService,
    private readonly fx: ShippingFxService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.ensureSeedProviders();
  }

  async ensureSeedProviders(): Promise<void> {
    const seed = [
      { code: BABEL_EXPRESS_CODE, name: 'Babel Express' },
      { code: SILA_SY_CODE, name: 'Sila-SY.com' },
      { code: DELIVERY_JOUD_CODE, name: 'Delivery Joud (Deliveroo Joud)' },
      { code: FATIH_CARGO_CODE, name: 'الفاتح للشحن (Fatih Cargo)' },
    ];
    for (const p of seed) {
      await this.prisma.shippingProvider.upsert({
        where: { code: p.code },
        create: { code: p.code, name: p.name, enabled: true },
        update: { name: p.name },
      });
    }
  }

  private static readonly ORIGIN_ADDRESS_ID = 'default';

  async getOriginAddress() {
    const row = await this.prisma.shippingOriginAddress.findUnique({
      where: { id: ShippingService.ORIGIN_ADDRESS_ID },
    });
    if (!row) return null;
    return {
      contactName: row.contactName,
      phone: row.phone,
      city: row.city,
      district: row.district,
      street: row.street,
      lat: row.lat != null ? Number(row.lat) : null,
      lng: row.lng != null ? Number(row.lng) : null,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async saveOriginAddress(
    input: {
      contactName: string;
      phone: string;
      city: string;
      district?: string;
      street: string;
      lat?: number;
      lng?: number;
    },
    userId: string,
  ) {
    const lat = Number.isFinite(input.lat) ? input.lat : null;
    const lng = Number.isFinite(input.lng) ? input.lng : null;
    await this.prisma.shippingOriginAddress.upsert({
      where: { id: ShippingService.ORIGIN_ADDRESS_ID },
      create: {
        id: ShippingService.ORIGIN_ADDRESS_ID,
        contactName: input.contactName.trim(),
        phone: input.phone.trim(),
        city: input.city.trim(),
        district: input.district?.trim() || null,
        street: input.street.trim(),
        lat,
        lng,
        updatedByUserId: userId,
      },
      update: {
        contactName: input.contactName.trim(),
        phone: input.phone.trim(),
        city: input.city.trim(),
        district: input.district?.trim() || null,
        street: input.street.trim(),
        lat,
        lng,
        updatedByUserId: userId,
      },
    });
    return this.getOriginAddress();
  }

  /**
   * Store the collection currency and the converted amount. The original
   * codAmount and currency stay as the order values.
   */
  async saveCodCollection(outboundOrderId: string, collectionCurrency: string) {
    const order = await this.prisma.outboundOrder.findUnique({
      where: { id: outboundOrderId },
      include: {
        omsOrder: { select: { id: true, codAmount: true, currency: true, paymentMethod: true } },
      },
    });
    if (!order) throw new NotFoundException('Outbound order not found');
    // D-159: a prepaid order has no COD, so there is nothing to convert.
    if (effectivePaymentMethod(order.omsOrder, order) === 'PREPAID') return this.clearCodCollection(outboundOrderId);
    const originalAmount = Number(order.omsOrder?.codAmount ?? order.codAmount ?? 0);
    const originalCurrency = order.omsOrder?.currency?.trim() || order.currency || 'USD';
    assertCollectionChoice(originalCurrency);
    const rate = await this.fx.usableRate();
    const converted = convertCodCollection({
      orderAmount: originalAmount,
      orderCurrency: originalCurrency,
      // D-160: "SYP" chosen on the form is the new lira.
      collectionCurrency: parseOrderCurrency(collectionCurrency) ?? collectionCurrency,
      usdToSypRate: rate?.rate ?? null,
      rateSource: rate?.source ?? null,
      rateAt: rate?.at ?? null,
    });
    if ('error' in converted) {
      throw new BadRequestException({
        message:
          converted.error === 'missing_rate'
            ? 'No USD/SYP exchange rate is available. Set one on Carriers before converting COD.'
            : 'COD amount is not a valid number.',
        code: 'SHIPMENT_CURRENCY',
        fields: { currency: 'missing_rate' },
      });
    }
    const data = {
      codCollectionCurrency: converted.currency,
      codCollectionAmount: new Prisma.Decimal(converted.amount),
      codFxRate: converted.rate != null ? new Prisma.Decimal(converted.rate) : null,
      codFxSource: converted.source,
      codFxAt: converted.rateAt ? new Date(converted.rateAt) : null,
    };
    await this.prisma.outboundOrder.update({ where: { id: order.id }, data });
    if (order.omsOrder?.id) {
      await this.prisma.omsOrder.update({ where: { id: order.omsOrder.id }, data });
    }
    return {
      originalAmount,
      originalCurrency,
      ...converted,
    };
  }

  /** Drop a previously chosen collection so All uses the original order currency. */
  async clearCodCollection(outboundOrderId: string) {
    const order = await this.prisma.outboundOrder.findUnique({
      where: { id: outboundOrderId },
      select: { id: true, omsOrder: { select: { id: true } } },
    });
    if (!order) throw new NotFoundException('Outbound order not found');
    const data = {
      codCollectionCurrency: null,
      codCollectionAmount: null,
      codFxRate: null,
      codFxSource: null,
      codFxAt: null,
    };
    await this.prisma.outboundOrder.update({ where: { id: order.id }, data });
    if (order.omsOrder?.id) {
      await this.prisma.omsOrder.update({ where: { id: order.omsOrder.id }, data });
    }
  }

  /**
   * Pickup party shared by every carrier. Comes only from the Carriers
   * origin address — never from the order, warehouse, or customer delivery address.
   */
  async getConfiguredPickupParty(): Promise<ShippingParty | undefined> {
    const row = await this.prisma.shippingOriginAddress.findUnique({
      where: { id: ShippingService.ORIGIN_ADDRESS_ID },
    });
    if (!row) return undefined;
    const phone = parsePhoneForBabel(row.phone);
    const street = row.street.trim();
    const city = row.city.trim();
    const district = row.district?.trim() || '';
    if (!row.contactName.trim() || !street || !city || !phone) return undefined;
    let lat = row.lat != null ? Number(row.lat) : undefined;
    let lng = row.lng != null ? Number(row.lng) : undefined;
    const cityRegion = district || city;
    const townNeighborhood = district || street;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      const resolved = this.resolveReceiverCoordinatesFromAddress({
        governorate: city,
        cityRegion,
        townNeighborhood,
      });
      if (resolved) {
        lat = resolved.lat;
        lng = resolved.lng;
      }
    }
    const neighbourhoodId = await this.babelAddress.resolveNeighbourhoodId({
      governorate: city,
      cityRegion,
      townNeighborhood,
    });
    return {
      name: row.contactName.trim(),
      phoneCountry: phone.country,
      phoneLocal: phone.phone,
      address: [street, district, city].filter(Boolean).join('، '),
      governorate: city,
      city,
      neighborhood: district || street,
      ...(Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : {}),
      ...(neighbourhoodId != null ? { neighbourhoodId } : {}),
    };
  }

  private readonly rateCache = new Map<
    string,
    { at: number; value: QuoteDestinationRatesResult }
  >();
  /** Coalesce identical in-flight rate requests (bulk stampede protection). */
  private readonly rateInflight = new Map<string, Promise<QuoteDestinationRatesResult>>();
  private providersQuoteCache:
    | {
        at: number;
        rows: Array<{
          code: string;
          name: string;
          liraCodAllowed: boolean | null;
          connection: {
            status: ShippingProviderConnectionStatus;
            encryptedUsername: string | null;
            encryptedPassword: string | null;
          } | null;
        }>;
      }
    | null = null;

  async lookupAreaBoundary(params: {
    governorate?: string | null;
    city?: string | null;
    neighborhood?: string | null;
  }): Promise<AreaBoundary | null> {
    return this.geo.lookupBoundary(params);
  }

  /** Internal Syria hierarchy → stored lat/lng for carrier adapters. */
  resolveReceiverCoordinatesFromAddress(input: {
    governorate?: string | null;
    cityRegion?: string | null;
    townNeighborhood?: string | null;
  }): { lat: number; lng: number } | null {
    const result = this.addressResolve.resolveFromAddress(input);
    if (!result.found) return null;
    return { lat: result.lat, lng: result.lng };
  }

  /**
   * Quote every connected adapter independently. One carrier failure does not fail the rest.
   */
  async quoteDestinationRates(dto: QuoteShippingRatesDto): Promise<QuoteDestinationRatesResult> {
    const includeAll = dto.includeAllDeliveryTypes === true;
    const cacheKey = JSON.stringify({
      lat: dto.receiverLat != null ? roundCoord(dto.receiverLat) : null,
      lng: dto.receiverLng != null ? roundCoord(dto.receiverLng) : null,
      neighbourhoodId: dto.neighbourhoodId ?? null,
      packageType: dto.packageType,
      weightKg: dto.weightKg,
      // When returning both modes, deliveryType must not split the cache.
      deliveryType: includeAll ? 'all' : dto.deliveryType,
      pickupType: dto.pickupType ?? null,
      volumeCbm: dto.volumeCbm ?? null,
      codAmount: dto.codAmount ?? null,
      parts: dto.parts?.map((p) => Number(p.weight)) ?? null,
      hubId: dto.hubId?.trim() || '',
      gov: dto.governorate?.trim() || '',
      city: dto.city?.trim() || '',
      hood: dto.neighborhood?.trim() || '',
      currency: dto.currency?.trim() || '',
      rateCurrency: dto.rateCurrency?.trim() || '',
      collectionMode: dto.collectionMode ?? 'explicit',
      payer: dto.payer ?? '',
      providerCode: dto.providerCode?.trim().toUpperCase() || '',
    });
    const cached = this.rateCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 60_000) {
      return cached.value;
    }

    const inflight = this.rateInflight.get(cacheKey);
    if (inflight) return inflight;

    const pending = this.quoteDestinationRatesUncached(dto, includeAll)
      .then((value) => {
        this.rateCache.set(cacheKey, { at: Date.now(), value });
        if (this.rateCache.size > 120) {
          const first = this.rateCache.keys().next().value;
          if (first) this.rateCache.delete(first);
        }
        return value;
      })
      .finally(() => {
        this.rateInflight.delete(cacheKey);
      });
    this.rateInflight.set(cacheKey, pending);
    return pending;
  }

  private async listEnabledProvidersForQuote() {
    const now = Date.now();
    if (this.providersQuoteCache && now - this.providersQuoteCache.at < 30_000) {
      return this.providersQuoteCache.rows;
    }
    const rows = await this.prisma.shippingProvider.findMany({
      where: { enabled: true },
      include: { connection: true },
      orderBy: { name: 'asc' },
    });
    this.providersQuoteCache = { at: now, rows };
    return rows;
  }

  private async quoteDestinationRatesUncached(
    dto: QuoteShippingRatesDto,
    includeAll: boolean,
  ): Promise<QuoteDestinationRatesResult> {
    const hasAddressNames = Boolean(dto.governorate?.trim() && dto.city?.trim());

    let receiverLat: number | null = null;
    let receiverLng: number | null = null;
    if (hasAddressNames) {
      const resolved = this.resolveReceiverCoordinatesFromAddress({
        governorate: dto.governorate,
        cityRegion: dto.city,
        townNeighborhood: dto.neighborhood,
      });
      if (resolved) {
        receiverLat = resolved.lat;
        receiverLng = resolved.lng;
      }
    }
    if (
      receiverLat == null &&
      dto.receiverLat != null &&
      dto.receiverLng != null &&
      Number.isFinite(dto.receiverLat) &&
      Number.isFinite(dto.receiverLng)
    ) {
      receiverLat = dto.receiverLat;
      receiverLng = dto.receiverLng;
    }

    const hasCoords =
      receiverLat != null &&
      receiverLng != null &&
      Number.isFinite(receiverLat) &&
      Number.isFinite(receiverLng);

    let neighbourhoodId =
      dto.neighbourhoodId != null && Number.isFinite(Number(dto.neighbourhoodId))
        ? Number(dto.neighbourhoodId)
        : null;
    if (neighbourhoodId == null) {
      neighbourhoodId = await this.babelAddress.resolveNeighbourhoodId({
        governorate: dto.governorate,
        cityRegion: dto.city,
        townNeighborhood: dto.neighborhood,
      });
    }

    const providerFilter = dto.providerCode?.trim().toUpperCase() || '';
    const providers = (await this.listEnabledProvidersForQuote()).filter((row) =>
      providerFilter ? row.code.toUpperCase() === providerFilter : true,
    );

    const quotes: ShippingRateQuote[] = [];
    const errors: ShippingRateError[] = [];
    const liraCod = Number(dto.codAmount) > 0 && parseOrderCurrency(dto.currency) === 'SYP_NEW';
    const pickup =
      (dto.pickupType ?? 'address') === 'hub' ? undefined : await this.getConfiguredPickupParty();

    await Promise.all(
      providers.map(async (row) => {
        const connected =
          row.connection?.status === ShippingProviderConnectionStatus.connected &&
          !!row.connection.encryptedUsername &&
          !!row.connection.encryptedPassword;
        if (!connected || !this.registry.has(row.code)) return;
        const adapter = this.registry.get(row.code);
        if (!adapter.capabilities.supportsQuote) return;

        try {
          const credentials = {
            username: this.encryption.decrypt(row.connection!.encryptedUsername!),
            password: this.encryption.decrypt(row.connection!.encryptedPassword!),
          };
          const baseInput = {
            receiverLat: hasCoords ? receiverLat! : 0,
            receiverLng: hasCoords ? receiverLng! : 0,
            neighbourhoodId: neighbourhoodId ?? undefined,
            packageType: dto.packageType,
            weightKg: dto.packageType === 'envelope' ? 1 : dto.weightKg,
            deliveryType: dto.deliveryType,
            pickupType: dto.pickupType ?? 'address',
            pickup,
            volumeCbm: dto.volumeCbm ?? undefined,
            governorate: dto.governorate,
            city: dto.city,
            neighborhood: dto.neighborhood,
            codAmount: dto.codAmount ?? undefined,
            // D-168: a lira COD is quoted in lira, so a fee added to it is the same money.
            currency: dto.rateCurrency ? wireCurrencyCode(dto.rateCurrency) : liraCod ? 'SYP' : undefined,
            ...(dto.hubId?.trim() ? { hubId: dto.hubId.trim() } : {}),
            ...(dto.parts && dto.parts.length > 0
              ? {
                  parts: dto.parts.map((p) => ({
                    weight: Math.max(0.1, Number(p.weight) || 0.1),
                  })),
                }
              : {}),
          };

          const rawResults = includeAll
            ? await this.collectProviderOptionsAllDeliveryTypes(adapter, credentials, baseInput)
            : adapter.getServiceOptions
              ? await adapter.getServiceOptions(credentials, baseInput)
              : [await adapter.getQuote(credentials, baseInput)];

          if (rawResults.length === 0) {
            errors.push({
              carrierId: row.code,
              carrierName: row.name,
              message: 'Provider quote returned no eligible service.',
            });
            return;
          }

          for (const res of rawResults) {
            if (res.shippable === false) continue;
            const quotedDeliveryType = res.effectiveDeliveryType ?? dto.deliveryType;
            const constraintReason = (liraCod ? this.liraRefusal(row, res, dto) : null) ?? carrierConstraintViolation({
              serviceName: res.serviceName,
              carrierName: res.providerName ?? row.name,
              weightKg: dto.weightKg,
              maxPartWeightKg: dto.parts?.length
                ? Math.max(...dto.parts.map((p) => Number(p.weight) || 0))
                : null,
              codAmount: dto.codAmount,
              // The currency COD is collected in.
              codCurrency: dto.currency,
              collectionMode: dto.collectionMode ?? 'explicit',
            });
            quotes.push({
              carrierId: row.code,
              carrierName: row.name,
              serviceId: res.serviceId ?? `${row.code}:${quotedDeliveryType}`,
              serviceName: res.serviceName ?? deliveryTypeLabel(quotedDeliveryType),
              available: constraintReason == null,
              ...(constraintReason ? { unavailableReason: constraintReason } : {}),
              price: res.price,
              // A carrier's pound prices are labelled with the unit the carrier uses (old or new).
              currency: carrierPriceCurrency(row.code, res.currency),
              sypUnit: carrierSypUnit(row.code),
              prices: (res.prices && res.prices.length > 0
                ? res.prices
                : [{ price: res.price, currency: res.currency || 'USD' }]
              ).map((p) => ({ ...p, currency: carrierPriceCurrency(row.code, p.currency) })),
              estimatedDeliveryMin: res.estimatedDeliveryMin,
              estimatedDeliveryMax: res.estimatedDeliveryMax,
              deliveryType: quotedDeliveryType,
              restrictions: res.restrictions,
              providerName: res.providerName ?? row.name,
              logoUrl: res.logoUrl,
              ...(res.hubs && res.hubs.length > 0
                ? {
                    hubs: res.hubs,
                    nearestHubId: res.nearestHubId ?? null,
                    nearestHubDetermined: Boolean(res.nearestHubDetermined),
                  }
                : {}),
            });
          }
        } catch (err) {
          this.logger.warn(
            `Rate quote failed for ${row.code}: ${err instanceof Error ? err.message : err}`,
          );
          errors.push({
            carrierId: row.code,
            carrierName: row.name,
            message: publicCarrierRateError(safeErrorMessage(err)),
          });
        }
      }),
    );

    return {
      inSelectedArea: hasCoords ? true : null,
      quotes: annotateRateQuotes(quotes, { snapshot: await this.comparisonRate() }),
      errors,
    };
  }

  /** Why this carrier or courier may not collect the lira COD of a quote request, else null. */
  private liraRefusal(
    provider: { code: string; name: string; liraCodAllowed: boolean | null },
    quote: ShippingQuoteResult,
    dto: QuoteShippingRatesDto,
  ): string | null {
    const cod = codForCarrier({
      providerCode: provider.code, courierName: `${quote.serviceName ?? ''} ${provider.name}`, codAmount: dto.codAmount, orderCurrency: 'SYP_NEW', liraAllowed: provider.liraCodAllowed,
    });
    if (!cod.ok) return `${cod.reason.en} / ${cod.reason.ar}`;
    // Sila asks each of its couriers for a lira price; one that answers in dollars does not work in lira.
    if (provider.code === SILA_SY_CODE && !isSyrianPound(quote.currency)) {
      return 'This courier is not available in lira. / هذا الناقل غير متاح بالليرة.';
    }
    return null;
  }

  /**
   * One HTTP /shipping/rates request → address + hub options.
   * Babel getServiceOptions already returns both; Sila needs a second call for hub.
   */
  private async collectProviderOptionsAllDeliveryTypes(
    adapter: {
      getServiceOptions?: (
        credentials: { username: string; password: string },
        input: Parameters<NonNullable<ShippingProvider['getServiceOptions']>>[1],
      ) => Promise<ShippingQuoteResult[]>;
      getQuote: (
        credentials: { username: string; password: string },
        input: Parameters<ShippingProvider['getQuote']>[1],
      ) => Promise<ShippingQuoteResult>;
      code?: string;
    },
    credentials: { username: string; password: string },
    baseInput: Parameters<ShippingProvider['getQuote']>[1],
  ): Promise<ShippingQuoteResult[]> {
    const quoteKey = (r: ShippingQuoteResult) =>
      `${r.serviceId ?? ''}::${r.effectiveDeliveryType ?? 'address'}::${r.price}::${r.currency}`;

    if (adapter.getServiceOptions) {
      // Babel already returns address+hub in one getServiceOptions call.
      // Sila is deliveryType-sensitive — call hub only when missing.
      const primary = await adapter.getServiceOptions(credentials, {
        ...baseInput,
        deliveryType: 'address',
      });
      const types = new Set(primary.map((r) => r.effectiveDeliveryType ?? 'address'));
      if (types.has('hub')) {
        return primary;
      }
      const hubOpts = await adapter.getServiceOptions(credentials, {
        ...baseInput,
        deliveryType: 'hub',
      });
      const merged = [...primary];
      const seen = new Set(primary.map(quoteKey));
      for (const r of hubOpts) {
        const k = quoteKey(r);
        if (!seen.has(k)) {
          seen.add(k);
          merged.push(r);
        }
      }
      return merged;
    }

    const [addressQuote, hubQuote] = await Promise.all([
      adapter.getQuote(credentials, { ...baseInput, deliveryType: 'address' }).catch(() => null),
      adapter.getQuote(credentials, { ...baseInput, deliveryType: 'hub' }).catch(() => null),
    ]);
    return [addressQuote, hubQuote].filter((q): q is ShippingQuoteResult => q != null);
  }

  /**
   * Resolve Babel neighbourhood id from stored id or unified address hierarchy names.
   */
  async resolveBabelNeighbourhoodId(input: {
    existingId?: number | string | null;
    governorate?: string | null;
    cityRegion?: string | null;
    townNeighborhood?: string | null;
  }): Promise<number | null> {
    const existing =
      input.existingId != null && input.existingId !== ''
        ? Number(input.existingId)
        : null;
    if (existing != null && Number.isFinite(existing) && existing > 0) {
      const valid = await this.babelAddress.validateNeighbourhoodId(existing, {
        governorate: input.governorate,
        cityRegion: input.cityRegion,
        townNeighborhood: input.townNeighborhood,
      });
      if (!valid) {
        throw new BadRequestException(
          `Babel neighbourhood ID ${existing} is invalid or does not match the delivery governorate/city.`,
        );
      }
      return existing;
    }
    return this.babelAddress.resolveNeighbourhoodId({
      governorate: input.governorate,
      cityRegion: input.cityRegion,
      townNeighborhood: input.townNeighborhood,
    });
  }

  /**
   * Backend re-check before OMS create/update or Send Shipment.
   * Does not trust the frontend rate cards unless a fresh matching quote fingerprint is provided.
   */
  async assertLiveCarrierSelection(params: {
    fields: ShippingConfigFields;
    governorate?: string | null;
    city?: string | null;
    neighborhood?: string | null;
    requireQuote?: boolean;
    /** When present and fresh+matching, skip the live getQuote call. */
    quoteFingerprint?: QuoteFingerprint | null;
    shippingServiceId?: string | null;
    quotedAmount?: number | null;
    quotedCurrency?: string | null;
    partsKey?: string | null;
    codAmount?: number | null;
    collectionCurrency?: string | null;
  }): Promise<void> {
    if ((params.fields.shippingMethod ?? ShippingMethod.manual) !== ShippingMethod.carrier) {
      return;
    }
    const code = params.fields.shippingProviderCode?.trim();
    if (!code) {
      throw new BadRequestException('shippingProviderCode is required when shippingMethod=carrier.');
    }
    if (isRetiredCarrier(code)) throw new BadRequestException(RETIRED_CARRIER_MESSAGE);
    if (!this.registry.has(code)) {
      throw new BadRequestException(`Shipping provider "${code}" is not registered.`);
    }

    let lat = Number(params.fields.shippingReceiverLat);
    let lng = Number(params.fields.shippingReceiverLng);
    const addressCoords = this.resolveReceiverCoordinatesFromAddress({
      governorate: params.governorate,
      cityRegion: params.city,
      townNeighborhood: params.neighborhood,
    });
    if (addressCoords) {
      lat = addressCoords.lat;
      lng = addressCoords.lng;
    }
    const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);

    const neighbourhoodId = await this.resolveBabelNeighbourhoodId({
      existingId: params.fields.babelNeighbourhoodId,
      governorate: params.governorate,
      cityRegion: params.city,
      townNeighborhood: params.neighborhood,
    });
    const hasBabelHood = neighbourhoodId != null;
    const hasAddressNames = Boolean(
      params.governorate?.trim() && params.city?.trim() && params.neighborhood?.trim(),
    );
    const hasDestination = hasBabelHood || hasCoords || hasAddressNames;

    const weight = Number(params.fields.shippingWeightKg);
    const canQuote =
      hasDestination &&
      !!params.fields.shippingPackageType &&
      !!params.fields.shippingDeliveryType &&
      Number.isFinite(weight) &&
      weight > 0;

    if (!canQuote) {
      if (params.requireQuote) {
        throw new BadRequestException(
          'Shipping address (Governorate / City / Town), package type, weight, and delivery type are required to confirm the carrier.',
        );
      }
      return;
    }

    const destinationKey = buildDestinationKey({
      neighbourhoodId,
      governorate: params.governorate,
      city: params.city,
      neighborhood: params.neighborhood,
      lat: hasCoords ? lat : null,
      lng: hasCoords ? lng : null,
    });
    const serviceId =
      params.shippingServiceId?.trim() ||
      params.quoteFingerprint?.serviceId?.trim() ||
      '';
    const amount =
      params.quotedAmount != null
        ? Number(params.quotedAmount)
        : params.quoteFingerprint?.amount != null
          ? Number(params.quoteFingerprint.amount)
          : NaN;
    const currency =
      params.quotedCurrency?.trim() ||
      params.quoteFingerprint?.currency?.trim() ||
      'USD';
    const hubId = (params.fields.shippingHubId || '').trim();
    if (
      String(params.fields.shippingDeliveryType) === 'hub' &&
      params.quoteFingerprint &&
      (params.quoteFingerprint.hubId || '').trim() !== hubId
    ) {
      throw new BadRequestException(
        'Quote is stale after hub selection changed. Refresh the quote and confirm the new rate before sending.',
      );
    }

    if (
      params.quoteFingerprint &&
      serviceId &&
      Number.isFinite(amount) &&
      isQuoteFingerprintFresh(params.quoteFingerprint, {
        providerCode: code,
        serviceId,
        currency,
        amount,
        deliveryType: String(params.fields.shippingDeliveryType),
        packageType: String(params.fields.shippingPackageType),
        weightKg: params.fields.shippingPackageType === 'envelope' ? 1 : weight,
        destinationKey,
        partsKey: params.partsKey ?? params.quoteFingerprint.partsKey ?? '',
        hubId,
      })
    ) {
      this.logger.debug(
        `Skipping live re-quote for ${code} — fresh fingerprint matches destination/service.`,
      );
      return;
    }

    try {
      const { credentials } = await this.requireConnectedCredentials(code);
      const adapter = this.registry.get(code);
      await adapter.getQuote(credentials, {
        receiverLat: hasCoords ? lat : 0,
        receiverLng: hasCoords ? lng : 0,
        neighbourhoodId: neighbourhoodId ?? undefined,
        packageType: params.fields.shippingPackageType as 'box' | 'envelope',
        weightKg: params.fields.shippingPackageType === 'envelope' ? 1 : weight,
        deliveryType: params.fields.shippingDeliveryType as 'address' | 'hub',
        pickupType: (params.fields.shippingPickupType as 'address' | 'hub' | undefined) ?? undefined,
        volumeCbm:
          params.fields.shippingVolumeCbm != null
            ? Number(params.fields.shippingVolumeCbm)
            : undefined,
        governorate: params.governorate ?? undefined,
        city: params.city ?? undefined,
        neighborhood: params.neighborhood ?? undefined,
        ...(hubId ? { hubId } : {}),
      });
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException(publicCarrierRateError(safeErrorMessage(err)));
    }
  }

  async listProviders(): Promise<ShippingProviderAdminView[]> {
    const rows = await this.prisma.shippingProvider.findMany({
      where: { retiredAt: null },
      orderBy: { name: 'asc' },
      include: {
        connection: {
          include: {
            connectedBy: { select: { id: true, email: true, fullName: true } },
          },
        },
      },
    });
    return rows.map((p) => this.toProviderView(p));
  }

  async connectProvider(
    code: string,
    username: string,
    password?: string,
    userId?: string,
    webhookSecret?: string,
  ): Promise<ShippingProviderAdminView> {
    const provider = await this.requireProvider(code);
    if (!this.registry.has(code)) {
      throw new BadRequestException(`Provider "${code}" is not supported.`);
    }
    const cleanUser = username.trim();
    const cleanPass =
      password?.trim() ||
      (code === SILA_SY_CODE || code === FATIH_CARGO_CODE ? 'N/A' : '');
    const cleanSecret = webhookSecret?.trim() || undefined;

    const adapter = this.registry.get(code);
    const test = await adapter.testConnection({ username: cleanUser, password: cleanPass });
    if (!test.ok) {
      throw new BadRequestException(test.message ?? 'Connection test failed.');
    }

    const encryptedUsername = this.encryption.encrypt(cleanUser);
    const encryptedPassword = this.encryption.encrypt(cleanPass);

    await this.prisma.shippingProviderConnection.upsert({
      where: { providerId: provider.id },
      create: {
        providerId: provider.id,
        status: ShippingProviderConnectionStatus.connected,
        encryptedUsername,
        encryptedPassword,
        webhookSecret: cleanSecret,
        connectedByUserId: userId,
        lastTestedAt: new Date(),
        lastTestStatus: 'ok',
        lastErrorSafe: null,
      },
      update: {
        status: ShippingProviderConnectionStatus.connected,
        encryptedUsername,
        encryptedPassword,
        ...(cleanSecret ? { webhookSecret: cleanSecret } : {}),
        connectedByUserId: userId,
        lastTestedAt: new Date(),
        lastTestStatus: 'ok',
        lastErrorSafe: null,
      },
    });

    return this.getProviderView(code);
  }

  async testProvider(code: string): Promise<{ ok: boolean; message?: string }> {
    const { credentials, provider } = await this.requireConnectedCredentials(code);
    const adapter = this.registry.get(code);
    const result = await adapter.testConnection(credentials);
    await this.prisma.shippingProviderConnection.update({
      where: { providerId: provider.id },
      data: {
        lastTestedAt: new Date(),
        lastTestStatus: result.ok ? 'ok' : 'failed',
        lastErrorSafe: result.ok ? null : (result.message ?? 'Test failed').slice(0, 500),
      },
    });
    return result;
  }

  async disconnectProvider(code: string): Promise<ShippingProviderAdminView> {
    const provider = await this.requireProvider(code);
    await this.prisma.shippingProviderConnection.upsert({
      where: { providerId: provider.id },
      create: {
        providerId: provider.id,
        status: ShippingProviderConnectionStatus.disconnected,
        encryptedUsername: null,
        encryptedPassword: null,
        connectedByUserId: null,
        lastTestedAt: null,
        lastTestStatus: null,
        lastErrorSafe: null,
      },
      update: {
        status: ShippingProviderConnectionStatus.disconnected,
        encryptedUsername: null,
        encryptedPassword: null,
        connectedByUserId: null,
        lastTestStatus: null,
        lastErrorSafe: null,
      },
    });
    return this.getProviderView(code);
  }

  /**
   * Idempotent carrier handoff when outbound enters ready_to_ship.
   * Manual shipping: no-op.
   *
   * OMS-linked outbound shares one external shipment identity with its OMS order:
   * carrier_shipments are owned by the outbound (warehouse execution), and OMS
   * tracking/carrier fields are updated from the same result — never a second API call.
   *
   * Concurrency: claim a `pending` carrier_shipments row (partial unique index) before
   * calling the provider; reuse existing AWB/tracking when already present.
   */
  async ensureShipmentForOutbound(
    outboundOrderId: string,
    opts?: { acknowledgeNoExternalShipment?: boolean },
  ): Promise<void> {
    const order = await this.prisma.outboundOrder.findUnique({
      where: { id: outboundOrderId },
      include: {
        lines: {
          include: {
            product: {
              select: {
                weightKg: true,
                lengthCm: true,
                widthCm: true,
                heightCm: true,
                name: true,
              },
            },
          },
        },
        omsOrder: {
          select: {
            orderNumber: true,
            id: true,
            trackingNumber: true,
            carrier: true,
            status: true,
            paymentMethod: true,
            codAmount: true,
            currency: true,
            codCollectionCurrency: true,
            babelNeighbourhoodId: true,
            city: true,
            district: true,
            addressLine1: true,
            shippingServiceId: true,
            shippingHubId: true,
          },
        },
      },
    });
    if (!order) {
      this.logger.warn(`ensureShipmentForOutbound: outbound ${outboundOrderId} not found`);
      return;
    }

    if (order.shippingMethod !== ShippingMethod.carrier) {
      return;
    }

    const blockedOutbound = new Set([
      'externally_fulfilled',
      'shipped',
      'cancelled',
      'delivered',
      'returned',
    ]);
    if (blockedOutbound.has(order.status)) {
      this.logger.log(
        `ensureShipmentForOutbound: skip carrier for outbound ${outboundOrderId} status=${order.status}`,
      );
      return;
    }

    const omsStatus = order.omsOrder?.status;
    if (
      omsStatus &&
      [
        'shipped',
        'out_for_delivery',
        'delivered',
        'returned',
        'cancelled',
        'failed_delivery',
        'completed',
        'rejected',
      ].includes(omsStatus)
    ) {
      this.logger.log(
        `ensureShipmentForOutbound: skip carrier; OMS ${omsStatus} blocks warehouse handoff for ${outboundOrderId}`,
      );
      return;
    }

    const existingCreated = await this.prisma.carrierShipment.findFirst({
      where: {
        outboundOrderId,
        status: CarrierShipmentStatus.created,
      },
    });
    if (existingCreated) {
      return;
    }

    const ambiguousRow = await this.prisma.carrierShipment.findFirst({
      where: { outboundOrderId, status: CarrierShipmentStatus.failed },
      orderBy: { createdAt: 'desc' },
      select: { id: true, rawResultMeta: true, lastErrorSafe: true },
    });
    const ambiguousMeta = ambiguousRow?.rawResultMeta as
      | { shippingError?: { category?: string } }
      | null
      | undefined;
    const gate = mayCreateShipment({
      hasCreated: false,
      ambiguousOutstanding: ambiguousMeta?.shippingError?.category === 'ambiguous',
      acknowledged: opts?.acknowledgeNoExternalShipment === true,
    });
    if (!gate.allow && gate.reason === 'ambiguous') {
      this.logger.warn(
        JSON.stringify({
          msg: 'carrier_create_blocked',
          outboundOrderId,
          orderNumber: order.orderNumber,
          claimId: ambiguousRow?.id ?? null,
          category: 'ambiguous',
          field: null,
          outcome: 'blocked',
        }),
      );
      return;
    }

    // Partial success reuse: AWB already stored on outbound or linked OMS — never call provider again.
    // Do not reuse a previous carrier's AWB after the merchant selected a different provider.
    const existingAwb =
      order.trackingNumber?.trim() ||
      order.omsOrder?.trackingNumber?.trim() ||
      null;
    const selectedProvider = order.shippingProviderCode?.trim() || BABEL_EXPRESS_CODE;
    const leftoverCarrier = order.carrier ?? order.omsOrder?.carrier ?? null;
    if (existingAwb && leftoverAwbCompatibleWithProvider(selectedProvider, leftoverCarrier)) {
      const otherProviderAwb = await this.prisma.carrierShipment.findFirst({
        where: {
          outboundOrderId,
          providerCode: { not: selectedProvider },
          OR: [{ trackingNumber: existingAwb }, { externalAwb: existingAwb }],
        },
        select: { id: true },
      });
      if (!otherProviderAwb) {
        await this.persistCreatedFromExistingAwb({
          outboundOrderId,
          companyId: order.companyId,
          status: order.status,
          providerCode: selectedProvider,
          awb: existingAwb,
          carrierLabel: leftoverCarrier,
          omsOrderId: order.omsOrder?.id ?? null,
        });
        return;
      }
    }

    const providerCode = order.shippingProviderCode?.trim() || BABEL_EXPRESS_CODE;
    let provider;
    try {
      provider = await this.requireProvider(providerCode);
    } catch (err) {
      // A carrier that is switched off or retired still has its row: the refusal is shown on the order.
      const row = await this.prisma.shippingProvider.findUnique({ where: { code: providerCode }, select: { id: true } });
      await this.persistFailedShipment({
        outboundOrderId,
        providerId: row?.id ?? null,
        providerCode,
        error: safeErrorMessage(err),
      });
      this.emitOutboundShippingUpdate(order.companyId, outboundOrderId, order.status);
      return;
    }

    const connection = await this.prisma.shippingProviderConnection.findUnique({
      where: { providerId: provider.id },
    });
    if (
      !connection ||
      connection.status !== ShippingProviderConnectionStatus.connected ||
      !connection.encryptedUsername ||
      !connection.encryptedPassword
    ) {
      await this.persistFailedShipment({
        outboundOrderId,
        providerId: provider.id,
        providerCode,
        error: `${provider.name} is not connected.`,
      });
      this.emitOutboundShippingUpdate(order.companyId, outboundOrderId, order.status);
      return;
    }

    try {
      const babelNeighbourhoodId = await this.resolveBabelNeighbourhoodId({
        existingId:
          order.babelNeighbourhoodId ?? order.omsOrder?.babelNeighbourhoodId ?? null,
        governorate: order.city ?? order.omsOrder?.city,
        cityRegion: order.district ?? order.omsOrder?.district,
        townNeighborhood: order.addressLine1 ?? order.omsOrder?.addressLine1,
      });
      const resolvedCoords = this.resolveReceiverCoordinatesFromAddress({
        governorate: order.city ?? order.omsOrder?.city,
        cityRegion: order.district ?? order.omsOrder?.district,
        townNeighborhood: order.addressLine1 ?? order.omsOrder?.addressLine1,
      });
      assertCarrierShippingReady({
        shippingMethod: order.shippingMethod,
        shippingProviderCode: order.shippingProviderCode,
        shippingReceiverLat:
          resolvedCoords?.lat ??
          (order.shippingReceiverLat != null ? Number(order.shippingReceiverLat) : null),
        shippingReceiverLng:
          resolvedCoords?.lng ??
          (order.shippingReceiverLng != null ? Number(order.shippingReceiverLng) : null),
        shippingPackageType: order.shippingPackageType,
        shippingContents: order.shippingContents,
        shippingDeliveryType: order.shippingDeliveryType,
        shippingPickupType: order.shippingPickupType,
        shippingPayer: order.shippingPayer,
        shippingWeightKg: order.shippingWeightKg?.toString() ?? null,
        babelNeighbourhoodId,
      });
      if (resolvedCoords) {
        await this.prisma.outboundOrder.update({
          where: { id: outboundOrderId },
          data: {
            shippingReceiverLat: resolvedCoords.lat,
            shippingReceiverLng: resolvedCoords.lng,
            ...(babelNeighbourhoodId != null ? { babelNeighbourhoodId } : {}),
          },
        });
      } else if (
        babelNeighbourhoodId != null &&
        order.babelNeighbourhoodId == null
      ) {
        await this.prisma.outboundOrder.update({
          where: { id: outboundOrderId },
          data: { babelNeighbourhoodId },
        });
      }
    } catch (err) {
      await this.persistFailedShipment({
        outboundOrderId,
        providerId: provider.id,
        providerCode,
        error: safeErrorMessage(err),
      });
      this.emitOutboundShippingUpdate(order.companyId, outboundOrderId, order.status);
      return;
    }

    const phone = parsePhoneForBabel(order.recipientPhone, order.shippingPhoneCountry);
    if (!phone) {
      const reason = !order.recipientPhone?.trim()
        ? 'Recipient phone number is missing. Add a phone number to the order before sending.'
        : 'Recipient phone could not be parsed into country dial code + local number. Set shippingPhoneCountry.';
      await this.persistFailedShipment({
        outboundOrderId,
        providerId: provider.id,
        providerCode,
        error: reason,
      });
      this.emitOutboundShippingUpdate(order.companyId, outboundOrderId, order.status);
      return;
    }

    const weightKg = Number(order.shippingWeightKg);
    if (!Number.isFinite(weightKg) || weightKg <= 0) {
      await this.persistFailedShipment({
        outboundOrderId,
        providerId: provider.id,
        providerCode,
        error: 'Shipment weight is missing or invalid.',
      });
      this.emitOutboundShippingUpdate(order.companyId, outboundOrderId, order.status);
      return;
    }

    const address =
      composeDestinationAddress({
        destinationAddress: order.destinationAddress,
        addressLine1: order.addressLine1 ?? undefined,
        addressLine2: order.addressLine2 ?? undefined,
        district: order.district ?? undefined,
        city: order.city ?? undefined,
      }) ||
      order.destinationAddress ||
      '';

    if (!order.recipientName?.trim() || !address.trim()) {
      await this.persistFailedShipment({
        outboundOrderId,
        providerId: provider.id,
        providerCode,
        error: 'Recipient name and address are required for carrier shipping.',
      });
      this.emitOutboundShippingUpdate(order.companyId, outboundOrderId, order.status);
      return;
    }

    let username: string;
    let password: string;
    try {
      username = this.encryption.decrypt(connection.encryptedUsername);
      password = this.encryption.decrypt(connection.encryptedPassword);
    } catch (err) {
      await this.persistFailedShipment({
        outboundOrderId,
        providerId: provider.id,
        providerCode,
        error: 'Failed to decrypt provider credentials.',
      });
      this.emitOutboundShippingUpdate(order.companyId, outboundOrderId, order.status);
      return;
    }

    const claimId = await this.claimPendingShipment({
      outboundOrderId,
      providerId: provider.id,
      providerCode,
    });
    if (!claimId) {
      // Another worker holds pending/created — do not call the provider again.
      return;
    }

    const oms = order.omsOrder;
    const paymentMethod = effectivePaymentMethod(oms, order);
    const rawCodAmount = oms?.codAmount != null ? oms.codAmount : order.codAmount;
    const orderCurrency = oms?.currency?.trim() ? oms.currency : order.currency;
    const isCod = paymentMethod === 'COD';
    const originalAmount = isCod && rawCodAmount != null ? Number(rawCodAmount) : 0;
    const explicitCollection =
      oms?.codCollectionCurrency?.trim() || order.codCollectionCurrency?.trim() || '';
    const collectionMode = explicitCollection ? 'explicit' : 'all';

    if (isCod && (!Number.isFinite(originalAmount) || originalAmount <= 0)) {
      await this.failClaim(
        claimId,
        outboundOrderId,
        order.companyId,
        order.status,
        'COD order is missing a collectible amount. Set COD on the OMS order before Send Shipment.',
      );
      return;
    }

    let codAmount = originalAmount;
    let collectedIn: string | null = orderCurrency;
    let fxRate: number | null = null;
    let fxSource: string | null = null;
    let fxAt: string | null = null;
    // Staff may choose to collect a dollar order in lira. A lira COD is never converted (D-168).
    if (isCod && storedCurrency(orderCurrency) === 'USD') {
      const rate = await this.fx.usableRate();
      const converted = resolveCollectionForService({
        providerCode,
        serviceId: order.shippingServiceId ?? order.omsOrder?.shippingServiceId,
        deliveryType: order.shippingDeliveryType,
        orderAmount: originalAmount,
        orderCurrency,
        requestedCurrency: explicitCollection || orderCurrency,
        mode: collectionMode,
        usdToSypRate: rate?.rate ?? null,
        rateSource: rate?.source ?? null,
        rateAt: rate?.at ?? null,
      });
      if (!converted.ok) {
        const codFailure = classifyShippingError(converted.reason, {
          providerCode,
          correlationId: order.omsOrder?.orderNumber ?? order.orderNumber,
          codAmount: originalAmount,
          codCurrency: orderCurrency,
          originalAmount,
          originalCurrency: orderCurrency,
          quoteCurrency: order.shippingQuotedCurrency,
          payer: order.shippingPayer,
        });
        await this.failClaim(
          claimId,
          outboundOrderId,
          order.companyId,
          order.status,
          codFailure.message,
          codFailure,
        );
        return;
      }
      codAmount = converted.amount;
      collectedIn = converted.currency;
      fxRate = converted.rate;
      fxSource = converted.source;
      fxAt = converted.rateAt;
    }
    const serviceForCod = order.shippingServiceId ?? order.omsOrder?.shippingServiceId ?? null;
    const wire = this.codFor(provider, serviceForCod, isCod ? codAmount : 0, collectedIn);
    if (!wire.ok) {
      const refusal = codRefusalFailure(wire, { correlationId: order.omsOrder?.orderNumber ?? order.orderNumber });
      await this.failClaim(claimId, outboundOrderId, order.companyId, order.status, refusal.message, refusal);
      return;
    }
    codAmount = wire.amount;
    const codCurrency = wire.currency;

    const pickup = await this.getConfiguredPickupParty();
    if (!pickup) {
      await this.failClaim(
        claimId,
        outboundOrderId,
        order.companyId,
        order.status,
        'Pickup address is not set. A super admin must save it once on Carriers.',
      );
      return;
    }

    const adapter = this.registry.get(providerCode);
    const reference =
      order.omsOrder?.orderNumber ?? order.orderNumber ?? order.clientReference ?? undefined;

    const located = this.addressResolve.resolveFromAddress({
      governorate: order.city ?? order.omsOrder?.city,
      cityRegion: order.district ?? order.omsOrder?.district,
      townNeighborhood: order.addressLine1 ?? order.omsOrder?.addressLine1,
    });
    const receiverGovernorate = order.city ?? order.omsOrder?.city;
    const receiverCity = located.found && located.cityRegion
      ? located.cityRegion
      : order.district ?? order.omsOrder?.district;
    const receiverNeighborhood = located.found && located.townNeighborhood
      ? located.townNeighborhood
      : order.addressLine1 ?? order.omsOrder?.addressLine1;
    const babelNeighbourhoodId =
      order.babelNeighbourhoodId ??
      order.omsOrder?.babelNeighbourhoodId ??
      (await this.resolveBabelNeighbourhoodId({
        governorate: located.found && located.governorate ? located.governorate : receiverGovernorate,
        cityRegion: receiverCity,
        townNeighborhood: receiverNeighborhood,
      }));

    const physicalParts = buildPhysicalShipmentParts(
      (order.lines ?? []).map((line) => ({
        productId: line.productId,
        productName: line.product?.name ?? 'item',
        quantity: Number(line.requestedQuantity),
        weightKg: line.product?.weightKg != null ? Number(line.product.weightKg) : null,
        lengthCm: line.product?.lengthCm != null ? Number(line.product.lengthCm) : null,
        widthCm: line.product?.widthCm != null ? Number(line.product.widthCm) : null,
        heightCm: line.product?.heightCm != null ? Number(line.product.heightCm) : null,
      })),
    );
    const weightByProductId = new Map(
      (order.lines ?? []).map((line) => [
        line.productId,
        line.product?.weightKg != null && Number(line.product.weightKg) > 0
          ? Number(line.product.weightKg)
          : 0.1,
      ]),
    );
    const savedCartons = parseShippingCartons(
      (order as { shippingPackages?: unknown }).shippingPackages,
    );
    const packageType = order.shippingPackageType === 'envelope' ? 'envelope' : 'box';
    const babelParts = savedCartons
      ? babelPartsFromCartons(savedCartons, weightByProductId, packageType)
      : toBabelWeightParts(physicalParts, packageType);

    this.logger.log(
      JSON.stringify({
        msg: 'babel_create_shipment_attempt',
        outboundOrderId,
        babelNeighbourhoodId,
        deliveryType: order.shippingDeliveryType,
        pickupType: order.shippingPickupType,
        packageType: order.shippingPackageType,
        partCount: babelParts.length,
        totalWeightKg: weightKg,
        payer: order.shippingPayer,
        isCod,
        codAmount: isCod ? codAmount : 0,
        codCurrency,
      }),
    );

    const shipmentReceiverLat =
      located.found && located.source === 'neighborhood'
        ? located.lat
        : Number(order.shippingReceiverLat) || (located.found ? located.lat : 0);
    const shipmentReceiverLng =
      located.found && located.source === 'neighborhood'
        ? located.lng
        : Number(order.shippingReceiverLng) || (located.found ? located.lng : 0);

    try {
      const preflight = preflightCarrierShipment({
        providerCode: provider.code,
        reference,
        payer: order.shippingPayer,
        codAmount: isCod && Number.isFinite(codAmount) ? codAmount : 0,
        codCurrency,
        quoteCurrency: order.shippingQuotedCurrency,
        receiverName: order.recipientName,
        receiverPhone: phoneTail(order.recipientPhone),
        receiverCity,
        receiverNeighborhood,
        receiverAddress: address.trim(),
        senderName: pickup.name,
        senderPhone: phoneTail(pickup.phoneLocal),
        senderNeighborhood: pickup.neighborhood ?? pickup.address,
        senderNeighborhoodId: pickup.neighbourhoodId,
        senderLat: pickup.lat,
        senderLng: pickup.lng,
        pickupType: 'address',
        deliveryType: order.shippingDeliveryType,
        serviceId: order.shippingServiceId ?? order.omsOrder?.shippingServiceId,
        weightKg,
      });
      if (!preflight.ok) {
        this.logger.warn(
          JSON.stringify({
            msg: 'carrier_preflight_stop',
            outboundOrderId,
            orderNumber: order.omsOrder?.orderNumber ?? order.orderNumber,
            provider: provider.code,
            claimId,
            category: preflight.failure.category,
            field: preflight.failure.field,
            outcome: 'preflight',
          }),
        );
        await this.failClaim(
          claimId,
          outboundOrderId,
          order.companyId,
          order.status,
          preflight.failure.message,
          preflight.failure,
        );
        return;
      }

      const serviceId =
        order.shippingServiceId ??
        order.omsOrder?.shippingServiceId ??
        undefined;
      const hubForQuote =
        order.shippingDeliveryType === 'hub'
          ? order.shippingHubId ?? order.omsOrder?.shippingHubId ?? undefined
          : undefined;
      const sendQuote = await this.sendTimeQuote({
        order,
        providerCode: provider.code,
        adapter,
        credentials: { username, password },
        serviceId,
        quoteInput: {
          receiverLat: shipmentReceiverLat,
          receiverLng: shipmentReceiverLng,
          neighbourhoodId: babelNeighbourhoodId != null ? Number(babelNeighbourhoodId) : undefined,
          packageType: order.shippingPackageType === 'envelope' ? 'envelope' : 'box',
          weightKg: order.shippingPackageType === 'envelope' ? 1 : weightKg,
          parts: babelParts,
          deliveryType: order.shippingDeliveryType === 'hub' ? 'hub' : 'address',
          pickupType: 'address',
          pickup,
          governorate: receiverGovernorate ?? undefined,
          city: receiverCity ?? undefined,
          neighborhood: receiverNeighborhood ?? undefined,
          codAmount: isCod && Number.isFinite(codAmount) ? codAmount : 0,
          currency: codCurrency,
          ...(hubForQuote ? { hubId: hubForQuote } : {}),
        },
      });
      const result = await adapter.createShipment(
        { username, password },
        {
          reference,
          serviceId,
          receiver: {
            name: order.recipientName.trim(),
            phoneCountry: phone.country,
            phoneLocal: phone.phone,
            address: address.trim(),
            lat: shipmentReceiverLat,
            lng: shipmentReceiverLng,
            neighbourhoodId:
              babelNeighbourhoodId != null ? Number(babelNeighbourhoodId) : undefined,
            governorate: receiverGovernorate ?? undefined,
            city: receiverCity ?? undefined,
            neighborhood: receiverNeighborhood ?? undefined,
          },
          packageType: order.shippingPackageType!,
          weightKg:
            order.shippingPackageType === 'envelope' ? 1 : weightKg,
          parts: babelParts,
          contents: order.shippingContents!.trim(),
          deliveryType: order.shippingDeliveryType!,
          pickupType: 'address',
          pickup,
          payer: order.shippingPayer!,
          // Non-COD: amount 0 disables COD per Babel OpenAPI. COD: business amount + currency.
          codAmount: isCod && Number.isFinite(codAmount) ? codAmount : 0,
          currency: codCurrency,
          carrierShippingFee: feeInCodCurrency(order.shippingQuotedPrice, order.shippingQuotedCurrency, codCurrency),
          items: (order.lines ?? []).map((line) => ({
            name: line.product?.name ?? 'item',
            quantity: Math.max(1, Number(line.requestedQuantity) || 1),
            weight:
              line.product?.weightKg != null && Number(line.product.weightKg) > 0
                ? Number(line.product.weightKg)
                : 0.1,
          })),
          ...(order.shippingDeliveryType === 'hub'
            ? {
                hubId:
                  order.shippingHubId ??
                  order.omsOrder?.shippingHubId ??
                  undefined,
              }
            : {}),
        },
      );

      await this.prisma.$transaction(async (tx) => {
        const again = await tx.carrierShipment.findFirst({
          where: { outboundOrderId, status: CarrierShipmentStatus.created },
        });
        if (again) {
          await tx.carrierShipment.update({
            where: { id: claimId },
            data: {
              status: CarrierShipmentStatus.failed,
              lastErrorSafe: 'Superseded by existing created shipment',
            },
          });
          return;
        }

        const courierTracking = result.trackingNumber?.trim() || '';
        // Sila's cargo id stays on externalAwb. The carrier AWB may arrive later.
        const storedTracking =
          provider.code === 'SILA_SY' ? courierTracking || null : courierTracking || result.awb.trim();
        await tx.carrierShipment.update({
          where: { id: claimId },
          data: {
            externalAwb: result.awb,
            trackingNumber: storedTracking,
            status: CarrierShipmentStatus.created,
            lastErrorSafe: null,
            rawResultMeta: {
              ...(result.raw && typeof result.raw === 'object' ? (result.raw as object) : { awb: result.awb }),
              ...(result.partBarcodes ? { partBarcodes: result.partBarcodes } : {}),
              codCollection: {
                originalAmount,
                originalCurrency: orderCurrency ?? null,
                amount: codAmount,
                currency: codCurrency,
                rate: fxRate,
                source: fxSource,
                rateAt: fxAt,
              },
            } as Prisma.InputJsonValue,
          },
        });

        // Owner 2026-12-12: first quote (fixed) + actual fee starting equal to it.
        await recordShipmentQuoteAndInitialFee(tx, {
          carrierShipmentId: claimId,
          providerCode: provider.code,
          quote: sendQuote,
          bookingRaw: result.raw,
        });

        const identity = confirmedCarrierIdentityPatch({
          providerCode: provider.code,
          providerName: provider.name,
          serviceId: confirmedServiceIdForProvider(provider.code, order),
          trackingNumber: storedTracking,
          raw: result.raw ?? { awb: result.awb },
        });

        await tx.outboundOrder.update({
          where: { id: outboundOrderId },
          data: {
            ...identity,
            shippingPickupType: 'address',
          },
        });

        if (order.omsOrder?.id) {
          await tx.omsOrder.update({
            where: { id: order.omsOrder.id },
            data: identity,
          });
        }
      });

      this.emitOutboundShippingUpdate(order.companyId, outboundOrderId, order.status);
    } catch (err) {
      const raw = safeErrorMessage(err);
      const failure = err instanceof CodRefusedError ? codRefusalFailure(err.refusal, { correlationId: reference }) : classifyShippingError(raw, {
        providerCode: provider.code,
        carrierErrorCode: err instanceof SilaSyApiError ? err.code : null,
        correlationId: reference,
        payer: order.shippingPayer,
        codAmount,
        codCurrency,
        originalAmount,
        originalCurrency: orderCurrency,
        fxRate,
        quoteCurrency: order.shippingQuotedCurrency,
        receiverNeighborhood: order.addressLine1 ?? order.omsOrder?.addressLine1,
        senderNeighborhood: pickup.neighborhood ?? pickup.address,
      });
      if (failure.category === 'ambiguous' && adapter.findShipmentByReference && reference) {
        try {
          const found = await adapter.findShipmentByReference({ username, password }, reference);
          if (found?.awb) {
            const reconciledTracking =
              provider.code === 'SILA_SY'
                ? found.trackingNumber?.trim() || null
                : found.trackingNumber ?? found.awb;
            const identity = confirmedCarrierIdentityPatch({
              providerCode: provider.code,
              providerName: provider.name,
              serviceId: confirmedServiceIdForProvider(provider.code, order),
              trackingNumber: reconciledTracking,
              raw: { awb: found.awb },
            });
            await this.prisma.carrierShipment.update({
              where: { id: claimId },
              data: {
                status: CarrierShipmentStatus.created,
                externalAwb: found.awb,
                trackingNumber: reconciledTracking,
                lastErrorSafe: null,
              },
            });
            await this.prisma.outboundOrder.update({
              where: { id: outboundOrderId },
              data: {
                ...identity,
                shippingPickupType: 'address',
              },
            });
            if (order.omsOrder?.id) {
              await this.prisma.omsOrder.update({
                where: { id: order.omsOrder.id },
                data: identity,
              });
            }
            this.logger.warn(
              JSON.stringify({
                msg: 'carrier_ambiguous_reconciled',
                outboundOrderId,
                orderNumber: order.omsOrder?.orderNumber ?? order.orderNumber,
                provider: provider.code,
                claimId,
                category: 'ambiguous',
                field: null,
                outcome: 'created',
                awb: found.awb,
              }),
            );
            this.emitOutboundShippingUpdate(order.companyId, outboundOrderId, order.status);
            return;
          }
        } catch {
          /* lookup unsupported or empty — stay ambiguous */
        }
      }
      this.logger.warn(
        JSON.stringify({
          msg: 'carrier_create_failed',
          outboundOrderId,
          orderNumber: order.omsOrder?.orderNumber ?? order.orderNumber,
          provider: provider.code,
          claimId,
          category: failure.category,
          field: failure.field,
          outcome: 'failed',
          receiverPhoneTail: phoneTail(order.recipientPhone),
        }),
      );
      await this.failClaim(
        claimId,
        outboundOrderId,
        order.companyId,
        order.status,
        failure.message,
        failure,
      );
    }
  }

  /** D-168: the one gate for what this carrier is told to collect; also knows the courier behind an aggregator. */
  private codFor(
    provider: { code: string; name: string; liraCodAllowed: boolean | null },
    serviceId: string | null,
    codAmount: number,
    orderCurrency: string | null,
  ): WireCod {
    const courier = confirmedCarrierDisplayName({ providerCode: provider.code, providerName: provider.name, serviceId, raw: null });
    return codForCarrier({ providerCode: provider.code, courierName: courier, codAmount, orderCurrency, liraAllowed: provider.liraCodAllowed });
  }

  /** The rate prices are compared by: the managed one, or none (0); no built-in rate stands in for it. */
  private async comparisonRate(): Promise<FxRateSnapshot> {
    const rate = await this.fx.usableRate();
    return { usdToSypRate: rate?.rate ?? 0, source: rate?.source ?? FX_SOURCE_NONE, timestamp: rate?.at ?? new Date().toISOString() };
  }

  /** Prices are kept for a minute; a carrier's setting that changed must be seen at once. */
  forgetQuotes(): void {
    this.rateCache.clear();
    this.providersQuoteCache = null;
  }

  /**
   * Mark a claimed pending shipment as failed with a safe user-facing reason.
   */
  private async failClaim(
    claimId: string,
    outboundOrderId: string,
    companyId: string,
    orderStatus: string,
    message: string,
    failure?: ShippingFailure,
  ) {
    const existing = await this.prisma.carrierShipment.findUnique({
      where: { id: claimId },
      select: { rawResultMeta: true },
    });
    await this.prisma.carrierShipment.update({
      where: { id: claimId },
      data: {
        status: CarrierShipmentStatus.failed,
        lastErrorSafe: (failure ? packShippingError(failure) : message).slice(0, 2000),
        ...(failure
          ? {
              rawResultMeta: mergeShipmentRawMeta(existing?.rawResultMeta, {
                shippingError: failure,
              }) as Prisma.InputJsonValue,
            }
          : {}),
      },
    });
    this.emitOutboundShippingUpdate(companyId, outboundOrderId, orderStatus);
  }

  /**
   * Claim exclusive right to call the carrier API for this outbound.
   * Returns the pending row id, or null if another claim/created already exists.
   */
  private async claimPendingShipment(params: {
    outboundOrderId: string;
    providerId: string;
    providerCode: string;
  }): Promise<string | null> {
    try {
      const row = await this.prisma.carrierShipment.create({
        data: {
          outboundOrderId: params.outboundOrderId,
          providerId: params.providerId,
          providerCode: params.providerCode,
          status: CarrierShipmentStatus.pending,
        },
        select: { id: true },
      });
      return row.id;
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        this.logger.log(
          `claimPendingShipment: in-flight or created shipment already exists for outbound ${params.outboundOrderId}`,
        );
        return null;
      }
      throw err;
    }
  }

  /** Persist a created shipment from an AWB already on the order (no provider call). */
  private async persistCreatedFromExistingAwb(params: {
    outboundOrderId: string;
    companyId: string;
    status: string;
    providerCode: string;
    awb: string;
    carrierLabel: string | null;
    omsOrderId: string | null;
  }) {
    let providerId: string | null = null;
    try {
      const provider = await this.requireProvider(params.providerCode);
      providerId = provider.id;
    } catch {
      this.logger.warn(
        `persistCreatedFromExistingAwb: provider ${params.providerCode} missing; skip row for ${params.outboundOrderId}`,
      );
      return;
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        const again = await tx.carrierShipment.findFirst({
          where: {
            outboundOrderId: params.outboundOrderId,
            status: CarrierShipmentStatus.created,
          },
        });
        if (again) return;

        await tx.carrierShipment.create({
          data: {
            outboundOrderId: params.outboundOrderId,
            providerId: providerId!,
            providerCode: params.providerCode,
            externalAwb: params.awb,
            trackingNumber: params.awb,
            status: CarrierShipmentStatus.created,
            lastErrorSafe: null,
            rawResultMeta: { reusedExistingAwb: true, awb: params.awb },
          },
        });

        if (params.carrierLabel) {
          await tx.outboundOrder.update({
            where: { id: params.outboundOrderId },
            data: {
              carrier: params.carrierLabel,
              trackingNumber: params.awb,
            },
          });
          if (params.omsOrderId) {
            await tx.omsOrder.update({
              where: { id: params.omsOrderId },
              data: {
                carrier: params.carrierLabel,
                trackingNumber: params.awb,
              },
            });
          }
        }
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        return;
      }
      throw err;
    }

    this.emitOutboundShippingUpdate(params.companyId, params.outboundOrderId, params.status);
  }

  async retryShipment(
    outboundOrderId: string,
    opts?: { acknowledgeNoExternalShipment?: boolean },
  ): Promise<{ ok: boolean }> {
    const created = await this.prisma.carrierShipment.findFirst({
      where: { outboundOrderId, status: CarrierShipmentStatus.created },
    });
    if (created) {
      throw new BadRequestException(
        'A successful carrier shipment already exists for this outbound order.',
      );
    }
    const latestFailed = await this.prisma.carrierShipment.findFirst({
      where: { outboundOrderId, status: CarrierShipmentStatus.failed },
      orderBy: { createdAt: 'desc' },
      select: { rawResultMeta: true, lastErrorSafe: true },
    });
    const latestError = (latestFailed?.rawResultMeta as { shippingError?: ShippingFailure } | null)
      ?.shippingError;
    const retryGate = mayCreateShipment({
      hasCreated: false,
      ambiguousOutstanding: latestError?.category === 'ambiguous',
      acknowledged: opts?.acknowledgeNoExternalShipment === true,
    });
    if (!retryGate.allow && retryGate.reason === 'ambiguous' && latestError) {
      throw new BadRequestException({
        message: latestFailed?.lastErrorSafe || latestError.message,
        code: latestError.code,
        fields: shippingFailureFields(latestError),
      });
    }
    const order = await this.prisma.outboundOrder.findUnique({
      where: { id: outboundOrderId },
      select: { id: true, shippingMethod: true, status: true },
    });
    if (!order) throw new NotFoundException('Outbound order not found.');
    if (order.shippingMethod !== ShippingMethod.carrier) {
      throw new BadRequestException('Outbound order is not configured for carrier shipping.');
    }
    if (order.status !== 'waiting_for_shipping_details' && order.status !== 'ready_to_ship' && order.status !== 'shipped') {
      throw new BadRequestException(
        'Retry is only available during Waiting for Shipping Details or after ready_to_ship.',
      );
    }

    // Release any stuck pending claim so retry can call the provider again.
    await this.prisma.carrierShipment.updateMany({
      where: { outboundOrderId, status: CarrierShipmentStatus.pending },
      data: {
        status: CarrierShipmentStatus.failed,
        lastErrorSafe: 'Pending claim released for retry',
      },
    });

    await this.ensureShipmentForOutbound(outboundOrderId, opts);
    return { ok: true };
  }

  async getLatestShipment(outboundOrderId: string) {
    return this.prisma.carrierShipment.findFirst({
      where: { outboundOrderId },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Decrypted credentials for a connected provider (quotes / labels). */
  async getDecryptedCredentials(code: string): Promise<{ username: string; password: string }> {
    const { credentials } = await this.requireConnectedCredentials(code);
    return credentials;
  }

  private async getProviderView(code: string): Promise<ShippingProviderAdminView> {
    const provider = await this.prisma.shippingProvider.findUnique({
      where: { code },
      include: {
        connection: {
          include: {
            connectedBy: { select: { id: true, email: true, fullName: true } },
          },
        },
      },
    });
    if (!provider) throw new NotFoundException(`Shipping provider "${code}" not found.`);
    return this.toProviderView(provider);
  }

  private toProviderView(
    provider: Prisma.ShippingProviderGetPayload<{
      include: {
        connection: {
          include: { connectedBy: { select: { id: true, email: true, fullName: true } } };
        };
      };
    }>,
  ): ShippingProviderAdminView {
    const conn = provider.connection;
    let usernameMasked: string | null = null;
    if (conn?.encryptedUsername) {
      try {
        usernameMasked = maskUsername(this.encryption.decrypt(conn.encryptedUsername));
      } catch {
        usernameMasked = '********';
      }
    }
    const connected = conn?.status === ShippingProviderConnectionStatus.connected;
    const adapter = this.registry.has(provider.code) ? this.registry.get(provider.code) : null;
    return {
      code: provider.code,
      name: provider.name,
      enabled: provider.enabled,
      status: connected ? 'connected' : 'disconnected',
      connected,
      usernameMasked,
      connectedBy: conn?.connectedBy
        ? {
            id: conn.connectedBy.id,
            email: conn.connectedBy.email,
            fullName: conn.connectedBy.fullName,
          }
        : null,
      lastTestedAt: conn?.lastTestedAt?.toISOString() ?? null,
      lastTestStatus: conn?.lastTestStatus ?? null,
      lastErrorSafe: conn?.lastErrorSafe ?? null,
      webhookRegistered: Boolean(conn?.webhookSecret?.trim()),
      supportsWebhooks: Boolean(adapter?.capabilities?.supportsWebhooks),
      webhooksEnabled: provider.webhooksEnabled !== false,
      liraCodAllowed: mayCollectLira(provider.code, provider.liraCodAllowed),
    };
  }

  private async requireProvider(code: string) {
    if (isRetiredCarrier(code)) throw new BadRequestException(RETIRED_CARRIER_MESSAGE);
    const provider = await this.prisma.shippingProvider.findUnique({ where: { code } });
    if (!provider || !provider.enabled) {
      throw new NotFoundException(`Shipping provider "${code}" not found.`);
    }
    return provider;
  }

  private async requireConnectedCredentials(code: string) {
    const provider = await this.requireProvider(code);
    const connection = await this.prisma.shippingProviderConnection.findUnique({
      where: { providerId: provider.id },
    });
    if (
      !connection ||
      connection.status !== ShippingProviderConnectionStatus.connected ||
      !connection.encryptedUsername ||
      !connection.encryptedPassword
    ) {
      throw new BadRequestException(`${provider.name} is not connected.`);
    }
    try {
      return {
        provider,
        credentials: {
          username: this.encryption.decrypt(connection.encryptedUsername),
          password: this.encryption.decrypt(connection.encryptedPassword),
        },
      };
    } catch (err) {
      this.logger.warn(
        `Failed to decrypt credentials for ${code}: ${(err as Error)?.message ?? err}`,
      );
      throw new BadRequestException(
        `${provider.name} credentials cannot be decrypted. ` +
          `Disconnect and reconnect the provider (re-enter username/password) so they are encrypted with the current server key.`,
      );
    }
  }

  private async persistFailedShipment(params: {
    outboundOrderId: string;
    providerId: string | null;
    providerCode: string;
    error: string;
  }) {
    if (!params.providerId) {
      // Without a provider row we cannot satisfy FK — skip persist but log.
      this.logger.warn(
        `carrier_shipments skip (no providerId) outbound=${params.outboundOrderId}: ${params.error}`,
      );
      return;
    }
    await this.prisma.carrierShipment.create({
      data: {
        outboundOrderId: params.outboundOrderId,
        providerId: params.providerId,
        providerCode: params.providerCode,
        status: CarrierShipmentStatus.failed,
        lastErrorSafe: params.error.slice(0, 500),
      },
    });
  }

  /**
   * Submits a reshipment request to the original carrier API for an order being rolled back to Out for Delivery.
   * Returns { ok: true, awb, trackingNumber, providerCode } only if the carrier API accepts the shipment.
   */
  async reshipOutboundWithCarrier(params: {
    outboundOrderId: string;
  }): Promise<{
    ok: boolean;
    awb?: string;
    trackingNumber?: string;
    providerCode?: string;
    /** Owner 2026-12-12: the quote this shipment was sent with (value + currency), when known. */
    quote?: { amount: number; currency: string | null } | null;
    message?: string;
    raw?: unknown;
  }> {
    const { outboundOrderId } = params;
    const order = await this.prisma.outboundOrder.findUnique({
      where: { id: outboundOrderId },
      include: {
        lines: {
          include: {
            product: {
              select: {
                weightKg: true,
                lengthCm: true,
                widthCm: true,
                heightCm: true,
                name: true,
              },
            },
          },
        },
        omsOrder: {
          select: {
            orderNumber: true,
            id: true,
            trackingNumber: true,
            carrier: true,
            status: true,
            paymentMethod: true,
            codAmount: true,
            currency: true,
            codCollectionCurrency: true,
            babelNeighbourhoodId: true,
            city: true,
            district: true,
            addressLine1: true,
            shippingServiceId: true,
            shippingHubId: true,
          },
        },
        carrierShipments: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!order) {
      return { ok: false, message: `Outbound order ${outboundOrderId} not found.` };
    }

    const lastShipment = order.carrierShipments?.[0];
    const providerCode =
      order.shippingProviderCode?.trim() ||
      lastShipment?.providerCode?.trim() ||
      BABEL_EXPRESS_CODE;

    if (providerCode === 'manual' || order.shippingMethod === ShippingMethod.manual) {
      const generatedAwb = `RESENT-MANUAL-${Date.now().toString().slice(-6)}`;
      return {
        ok: true,
        awb: generatedAwb,
        trackingNumber: generatedAwb,
        providerCode: 'manual',
        message: 'Manual carrier reshipment recorded.',
      };
    }

    if (isRetiredCarrier(providerCode)) return { ok: false, message: RETIRED_CARRIER_MESSAGE };
    let provider;
    try {
      provider = await this.requireProvider(providerCode);
    } catch {
      return { ok: false, message: `Provider ${providerCode} is not configured.` };
    }

    const connection = await this.prisma.shippingProviderConnection.findUnique({
      where: { providerId: provider.id },
    });
    if (
      !connection ||
      connection.status !== ShippingProviderConnectionStatus.connected ||
      !connection.encryptedUsername ||
      !connection.encryptedPassword
    ) {
      return { ok: false, message: `${provider.name} is not connected.` };
    }

    let username: string;
    let password: string;
    try {
      username = this.encryption.decrypt(connection.encryptedUsername);
      password = this.encryption.decrypt(connection.encryptedPassword);
    } catch {
      return { ok: false, message: 'Failed to decrypt provider credentials.' };
    }

    const adapter = this.registry.get(providerCode);
    if (!adapter) {
      return { ok: false, message: `No adapter registered for provider ${providerCode}.` };
    }

    const pickup = await this.getConfiguredPickupParty();
    if (!pickup) {
      return { ok: false, message: 'Pickup origin address is not configured.' };
    }

    const weightKg = Number(order.shippingWeightKg) || 1;
    if (!order.recipientName?.trim()) {
      return { ok: false, message: 'Recipient name is missing.' };
    }
    const phone = parsePhoneForBabel(order.recipientPhone, order.shippingPhoneCountry);
    if (!phone) {
      return { ok: false, message: 'Recipient phone number is invalid.' };
    }

    const address =
      composeDestinationAddress({
        destinationAddress: order.destinationAddress,
        addressLine1: order.addressLine1 ?? undefined,
        addressLine2: order.addressLine2 ?? undefined,
        district: order.district ?? undefined,
        city: order.city ?? undefined,
      }) || order.destinationAddress || '';

    const receiverCity = order.city ?? order.omsOrder?.city;
    const receiverNeighborhood = order.addressLine1 ?? order.omsOrder?.addressLine1;
    const babelNeighbourhoodId =
      order.babelNeighbourhoodId ?? order.omsOrder?.babelNeighbourhoodId ?? undefined;

    const oms = order.omsOrder;
    const paymentMethod = effectivePaymentMethod(oms, order);
    const isCod = paymentMethod === 'COD';
    const rawCodAmount = oms?.codAmount != null ? oms.codAmount : order.codAmount;
    const orderCurrency = oms?.currency?.trim() ? oms.currency : order.currency;
    const wire = this.codFor(
      provider,
      order.shippingServiceId ?? oms?.shippingServiceId ?? null,
      isCod && rawCodAmount != null ? Number(rawCodAmount) : 0,
      orderCurrency,
    );
    if (!wire.ok) return { ok: false, message: wire.reason.en };
    const { amount: codAmount, currency: codCurrency } = wire;

    // Reshipment requires a fresh unique reference to prevent duplicate rejection by carrier
    const reference = `${oms?.orderNumber ?? order.orderNumber}-R${Date.now().toString().slice(-4)}`;

    const physicalParts = buildPhysicalShipmentParts(
      (order.lines ?? []).map((line) => ({
        productId: line.productId,
        productName: line.product?.name ?? 'item',
        quantity: Number(line.requestedQuantity),
        weightKg: line.product?.weightKg != null ? Number(line.product.weightKg) : null,
        lengthCm: line.product?.lengthCm != null ? Number(line.product.lengthCm) : null,
        widthCm: line.product?.widthCm != null ? Number(line.product.widthCm) : null,
        heightCm: line.product?.heightCm != null ? Number(line.product.heightCm) : null,
      })),
    );
    const weightByProductId = new Map(
      (order.lines ?? []).map((line) => [
        line.productId,
        line.product?.weightKg != null && Number(line.product.weightKg) > 0
          ? Number(line.product.weightKg)
          : 0.1,
      ]),
    );
    const savedCartons = parseShippingCartons(
      (order as { shippingPackages?: unknown }).shippingPackages,
    );
    const packageType = order.shippingPackageType === 'envelope' ? 'envelope' : 'box';
    const babelParts = savedCartons
      ? babelPartsFromCartons(savedCartons, weightByProductId, packageType)
      : toBabelWeightParts(physicalParts, packageType);

    try {
      const reshipServiceId = order.shippingServiceId ?? order.omsOrder?.shippingServiceId ?? undefined;
      const quote = await this.sendTimeQuote({
        order,
        providerCode: provider.code,
        adapter,
        credentials: { username, password },
        serviceId: reshipServiceId,
        quoteInput: {
          receiverLat: Number(order.shippingReceiverLat) || 0,
          receiverLng: Number(order.shippingReceiverLng) || 0,
          neighbourhoodId: babelNeighbourhoodId != null ? Number(babelNeighbourhoodId) : undefined,
          packageType: order.shippingPackageType === 'envelope' ? 'envelope' : 'box',
          weightKg: order.shippingPackageType === 'envelope' ? 1 : weightKg,
          parts: babelParts,
          deliveryType: order.shippingDeliveryType === 'hub' ? 'hub' : 'address',
          pickupType: 'address',
          pickup,
          governorate: receiverCity ?? undefined,
          city: order.district ?? undefined,
          neighborhood: receiverNeighborhood ?? undefined,
          codAmount: isCod && Number.isFinite(codAmount) ? codAmount : 0,
          currency: codCurrency,
        },
      });
      const result = await adapter.createShipment(
        { username, password },
        {
          reference,
          serviceId: reshipServiceId,
          receiver: {
            name: order.recipientName.trim(),
            phoneCountry: phone.country,
            phoneLocal: phone.phone,
            address: address.trim(),
            lat: Number(order.shippingReceiverLat) || 0,
            lng: Number(order.shippingReceiverLng) || 0,
            neighbourhoodId:
              babelNeighbourhoodId != null ? Number(babelNeighbourhoodId) : undefined,
            governorate: receiverCity ?? undefined,
            city: order.district ?? undefined,
            neighborhood: receiverNeighborhood ?? undefined,
          },
          packageType: order.shippingPackageType || 'box',
          weightKg: order.shippingPackageType === 'envelope' ? 1 : weightKg,
          parts: babelParts,
          contents: order.shippingContents?.trim() || 'Items',
          deliveryType: order.shippingDeliveryType || 'address',
          pickupType: 'address',
          pickup,
          payer: order.shippingPayer || 'sender',
          codAmount: isCod && Number.isFinite(codAmount) ? codAmount : 0,
          currency: codCurrency,
          carrierShippingFee: feeInCodCurrency(order.shippingQuotedPrice, order.shippingQuotedCurrency, codCurrency),
          items: (order.lines ?? []).map((line) => ({
            name: line.product?.name ?? 'item',
            quantity: Math.max(1, Number(line.requestedQuantity) || 1),
            weight:
              line.product?.weightKg != null && Number(line.product.weightKg) > 0
                ? Number(line.product.weightKg)
                : 0.1,
          })),
        },
      );

      return {
        ok: true,
        awb: result.awb,
        trackingNumber: result.trackingNumber || result.awb,
        providerCode: provider.code,
        raw: result.raw,
        quote,
      };
    } catch (err: any) {
      const msg = safeErrorMessage(err);
      this.logger.error(`reshipOutboundWithCarrier failed for order ${order.orderNumber}: ${msg}`, err.stack);
      return {
        ok: false,
        message: msg,
      };
    }
  }

  /**
   * Owner 2026-12-12: the carrier quote a shipment is sent with (value + currency). The quote saved
   * when the carrier was picked counts only when it belongs to this carrier; otherwise the carrier is
   * asked again for the chosen service just before booking. A price nobody knows (Joud) stays null.
   */
  private async sendTimeQuote(params: {
    order: { shippingProviderCode?: string | null; shippingQuotedPrice?: unknown; shippingQuotedCurrency?: string | null };
    providerCode: string;
    adapter: ShippingProvider;
    credentials: { username: string; password: string };
    serviceId?: string;
    quoteInput: ShippingQuoteInput;
  }): Promise<{ amount: number; currency: string | null } | null> {
    const saved = params.order.shippingQuotedPrice != null ? Number(params.order.shippingQuotedPrice) : NaN;
    const sameCarrier =
      (params.order.shippingProviderCode ?? '').trim().toUpperCase() === params.providerCode.trim().toUpperCase();
    // A 0 price means the carrier gave no real price (Joud), never free shipping.
    if (sameCarrier && Number.isFinite(saved) && saved > 0 && params.order.shippingQuotedCurrency?.trim()) {
      return { amount: saved, currency: carrierPriceCurrency(params.providerCode, params.order.shippingQuotedCurrency) };
    }
    try {
      const options = params.adapter.getServiceOptions
        ? await params.adapter.getServiceOptions(params.credentials, params.quoteInput)
        : [await params.adapter.getQuote(params.credentials, params.quoteInput)];
      const wanted = (params.serviceId ?? '').trim();
      const pick =
        (wanted ? options.find((o) => (o.serviceId ?? '').trim() === wanted) : undefined) ??
        (options.length === 1 || !wanted ? options[0] : undefined);
      if (!pick || !Number.isFinite(pick.price) || pick.price <= 0 || pick.restrictions?.includes('area_fee_unknown')) return null;
      return { amount: pick.price, currency: pick.currency?.trim() ? carrierPriceCurrency(params.providerCode, pick.currency) : null };
    } catch (err) {
      this.logger.warn(`sendTimeQuote: ${params.providerCode} quote failed: ${safeErrorMessage(err)}`);
      return null;
    }
  }

  private emitOutboundShippingUpdate(
    companyId: string,
    orderId: string,
    status: string,
  ) {
    try {
      this.realtime.emitOutboundOrderUpdated(companyId, {
        orderId,
        status,
        reason: 'shipping.shipment.updated',
      });
    } catch (err) {
      this.logger.warn(`realtime emit failed: ${safeErrorMessage(err)}`);
    }
  }
}

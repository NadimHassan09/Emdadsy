import { Injectable } from '@nestjs/common';
import { OmsPaymentMethod, Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';

import { ClientPrincipal } from '../../../common/auth/client-principal.types';
import { AuthPrincipal } from '../../../common/auth/current-user.types';
import { clientAuthPrincipal } from '../../../common/auth/client-auth-principal';
import { isWholeLira, outsideCode } from '../../../common/money/order-currency';
import { calendarTodayYmdServerLocal } from '../../../common/utils/order-planning-date';
import { CreateOmsOrderDto } from '../../oms/dto/oms-order.dto';
import { checkOmsDeliveryLocationLocally, resolveOmsDeliveryLocation } from '../../oms/oms-delivery-resolution';
import { OmsOrdersService } from '../../oms/oms-orders.service';
import { ShippingGeoService } from '../../shipping/shipping-geo.service';
import { OMS_ORDER_LEVEL_FIELDS } from './oms-client-import.schema';
import { buildOmsImportTemplateXlsx } from './import-template-xlsx';
import { readOmsTemplate } from './oms-template-reader';
import { templateCurrencyError } from './oms-import-template-stamp';
import { assertDiscreteUomPositiveIntegerQuantity } from '../../../common/utils/discrete-uom-quantity';
import { IMPORT_ADDRESS_FIELDS, matchImportAddress, type AddressChoices } from './oms-address-matcher';
import {
  matchImportPaymentMethod,
  parseImportChoices,
  parseImportShipDateColumns,
  validateImportCountryCode,
  validateImportOrderRef,
  validateImportPositiveQuantity,
  validateImportRecipientName,
  validateImportRecipientPhone,
  validateImportUnitPrice,
} from './oms-client-import.validation';
import { groupRowsByOrderNumber } from './order-import.grouping';
import type {
  ClientOrderImportSummary,
  ImportPreview,
  ImportPreviewOrder,
  ImportRowError,
} from './order-import.types';

const PAYMENT_LABEL: Record<OmsPaymentMethod, string> = {
  [OmsPaymentMethod.COD]: 'COD',
  [OmsPaymentMethod.PREPAID]: 'Prepaid',
  [OmsPaymentMethod.CREDIT]: 'Credit',
};

/** One order after every check: what the preview shows, plus what the import needs. */
type CheckedOrder = ImportPreviewOrder & {
  /** Set only when the order is ready. */
  payload: CreateOmsOrderDto | null;
  /** The order ref already exists (counted as a duplicate, not as invalid). */
  duplicateRef: boolean;
};

type MapSearch = { governorate?: string; city?: string; neighborhood?: string };

@Injectable()
export class OmsClientImportService {
  /** Map searches waiting behind the previews: one list per company, the last preview's (D-156). */
  private readonly mapSearches = new Map<string, MapSearch[]>();
  private searchingMap = false;

  constructor(
    private readonly omsOrders: OmsOrdersService,
    private readonly geo: ShippingGeoService,
  ) {}

  /** M2-04: the template lists the trader's own products in its SKU drop-down. */
  async getImportTemplateXlsx(companyId: string) {
    const products = await this.omsOrders.listProductsForImportTemplate(companyId);
    return buildOmsImportTemplateXlsx(products, await this.omsOrders.newOrderCurrency());
  }

  /** Admin download: the admin picks the client company first. */
  getImportTemplateXlsxFor(user: AuthPrincipal, companyIdRaw?: string) {
    return this.getImportTemplateXlsx(this.omsOrders.resolveImportCompanyId(user, companyIdRaw));
  }

  /** M2-04: check the file and show every order's state; nothing is created. */
  previewFile(
    client: ClientPrincipal,
    fileBuffer: Buffer,
    originalName?: string,
    choicesRaw?: unknown,
  ): Promise<ImportPreview> {
    return this.previewFileForCompany(
      clientAuthPrincipal(client),
      client.companyId,
      fileBuffer,
      originalName,
      choicesRaw,
    );
  }

  async previewFileForCompany(
    user: AuthPrincipal,
    companyIdRaw: string,
    fileBuffer: Buffer,
    originalName?: string,
    choicesRaw?: unknown,
  ): Promise<ImportPreview> {
    const { companyId, totalRows, orders } = await this.checkFile(
      user,
      companyIdRaw,
      fileBuffer,
      originalName,
      choicesRaw,
      true,
    );
    this.mapSearches.set(
      companyId,
      orders
        .filter((o) => o.status === 'ready' && o.payload)
        .map(({ payload }) => ({
          governorate: payload!.city,
          city: payload!.district,
          neighborhood: payload!.addressLine1,
        })),
    );
    void this.searchMapBehindPreviews();
    const shown: ImportPreviewOrder[] = orders.map(
      ({ payload: _payload, duplicateRef: _duplicateRef, ...order }) => order,
    );
    return {
      totalRows,
      ordersDetected: shown.length,
      ready: shown.filter((o) => o.status === 'ready').length,
      needsChoice: shown.filter((o) => o.status === 'needs_choice').length,
      withErrors: shown.filter((o) => o.status === 'error').length,
      possibleDuplicates: shown.filter((o) => o.warnings.length > 0).length,
      valuesCorrected: shown.some((o) => o.corrections.length > 0 || o.choices.length > 0),
      orders: shown,
    };
  }

  async importFile(
    client: ClientPrincipal,
    fileBuffer: Buffer,
    originalName?: string,
    choicesRaw?: unknown,
  ): Promise<ClientOrderImportSummary> {
    return this.importFileForCompany(
      clientAuthPrincipal(client),
      client.companyId,
      fileBuffer,
      originalName,
      choicesRaw,
    );
  }

  /**
   * M2-04: the file is checked again with the trader's picks; only ready orders are created.
   * Orders with errors or still waiting for a choice are left out and listed.
   */
  async importFileForCompany(
    user: AuthPrincipal,
    companyIdRaw: string,
    fileBuffer: Buffer,
    originalName?: string,
    choicesRaw?: unknown,
  ): Promise<ClientOrderImportSummary> {
    const { totalRows, orders } = await this.checkFile(user, companyIdRaw, fileBuffer, originalName, choicesRaw);
    const batchId = randomUUID();
    const errors: ImportRowError[] = [];
    const createdOrderNumbers: string[] = [];
    let created = 0;
    let invalid = 0;
    let duplicate = 0;
    let needsChoice = 0;

    for (const order of orders) {
      const listError = (error: string, field: string | null, rowNumber = order.key) =>
        errors.push({ rowNumber, orderNumber: order.orderRef, error, field });

      if (order.status === 'error') {
        if (order.duplicateRef) duplicate++;
        else invalid++;
        for (const p of order.problems) listError(p.message, p.field, p.rowNumber);
        continue;
      }
      if (order.status === 'needs_choice' || !order.payload) {
        needsChoice++;
        for (const c of order.choices) {
          listError(
            c.kind === 'suggested'
              ? `Confirm the ${c.field}: "${c.input}" looks like ${c.options[0]}.`
              : `Pick the ${c.field}: "${c.input}" could be ${c.options.join(' or ')}.`,
            c.field,
            c.rowNumber,
          );
        }
        continue;
      }

      try {
        // Same create path as manual /ecommerce-orders/new → waiting_for_confirmation.
        // Do NOT use bulkImport (that would create confirmed_waiting_for_admin_approval).
        // Do NOT create incomplete / needsInformation orders.
        const createdOrder = await this.omsOrders.create(user, order.payload, {
          provisionOutbound: false,
          needsInformation: false,
        });
        created++;
        createdOrderNumbers.push(createdOrder.orderNumber);
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          duplicate++;
          listError('Duplicate order reference.', 'order_number');
          continue;
        }
        invalid++;
        listError(err instanceof Error ? err.message : 'Create failed.', null);
      }
    }

    return {
      batchId,
      totalRows,
      ordersDetected: orders.length,
      created,
      incomplete: 0,
      invalid,
      duplicate,
      createdOrderNumbers,
      incompleteOrderNumbers: [],
      errors,
      needsChoice,
    };
  }

  /**
   * D-156: the import saves the map point of each address. It is searched while the client reads the preview.
   * These searches share one queue with every other order, so there is a single worker with one search at a time,
   * whatever the number of previews. A new preview replaces the list of the same company; companies take turns.
   */
  private async searchMapBehindPreviews(): Promise<void> {
    if (this.searchingMap) return;
    this.searchingMap = true;
    try {
      while (this.mapSearches.size > 0) {
        for (const [companyId, waiting] of [...this.mapSearches]) {
          const search = waiting.shift();
          if (!search) {
            if (this.mapSearches.get(companyId) === waiting) this.mapSearches.delete(companyId);
            continue;
          }
          try {
            await this.geo.lookupBoundary(search);
          } catch {
            // The import asks again and decides.
          }
        }
      }
    } finally {
      this.searchingMap = false;
    }
  }

  /** Every check on every order, collecting all problems instead of stopping at the first. */
  private async checkFile(
    user: AuthPrincipal,
    companyIdRaw: string,
    fileBuffer: Buffer,
    originalName: string | undefined,
    choicesRaw: unknown,
    /** The preview creates nothing, so it needs no map point: our own location list answers at once (D-156). */
    preview = false,
  ): Promise<{ companyId: string; totalRows: number; orders: CheckedOrder[] }> {
    const choices = parseImportChoices(choicesRaw);
    const companyId = this.omsOrders.resolveImportCompanyId(user, companyIdRaw);
    await this.omsOrders.assertBillingAllowed(companyId);
    // M2-04: only our template is accepted (stamp + version), read from its header row.
    const { currency, rows: dataRows } = readOmsTemplate(fileBuffer, originalName);
    // D-166: asked in the preview and again in the import, because the switch may move between them.
    if (currency !== (await this.omsOrders.newOrderCurrency())) throw templateCurrencyError();
    const groups = groupRowsByOrderNumber(dataRows, 'order_number', OMS_ORDER_LEVEL_FIELDS, {
      allowMissingOrderNumber: true,
    });
    const today = calendarTodayYmdServerLocal();

    const picksByRow = new Map<number, AddressChoices>();
    for (const c of choices) picksByRow.set(c.row, { ...picksByRow.get(c.row), [c.field]: c.value });

    const allSkus = Array.from(
      new Set(
        dataRows
          .map((r) => r.values.sku?.trim().toUpperCase())
          .filter((s): s is string => !!s),
      ),
    );
    const products = await this.omsOrders.findProductsBySkus(companyId, allSkus);
    const skuToProduct = new Map(products.map((p) => [p.sku.trim().toUpperCase(), p]));

    const orders: CheckedOrder[] = [];
    for (const group of groups) {
      const firstRow = group.rowNumbers[0] ?? 0;
      const order: CheckedOrder = {
        key: firstRow,
        rowNumbers: group.rowNumbers,
        orderRef: group.orderNumber.trim() || null,
        recipientName: (group.fields.recipient_name ?? '').trim() || null,
        status: 'ready',
        problems: [],
        corrections: [],
        choices: [],
        warnings: [],
        payload: null,
        duplicateRef: false,
      };
      orders.push(order);
      const problem = (message: string, field: string | null, rowNumber = firstRow) =>
        order.problems.push({ rowNumber, field, message });

      // M2-04: the order ref is optional (null = this row is its own order).
      const refResult = validateImportOrderRef(group.orderNumber);
      const orderRef = refResult.ok ? refResult.value : null;
      if (!refResult.ok) problem(refResult.message, 'order_number');
      if (group.conflict) problem(group.conflict.error, group.conflict.field);

      if (orderRef) {
        const existing = await this.omsOrders.findExistingByExternalReference(user, companyId, orderRef);
        if (existing) {
          order.duplicateRef = true;
          problem(`Duplicate order reference. Already exists as ${existing.orderNumber}.`, 'order_number');
        }
      }

      const shipDateResult = parseImportShipDateColumns(group.fields, today);
      const shipDate = shipDateResult.ok && shipDateResult.ymd >= today ? shipDateResult.ymd : null;
      if (!shipDateResult.ok) problem(shipDateResult.message, 'ship_date');
      else if (!shipDate) problem('Ship date cannot be before today.', 'ship_date');

      const nameResult = validateImportRecipientName(group.fields.recipient_name ?? '');
      if (!nameResult.ok) problem(nameResult.message, 'recipient_name');

      // M2-04: an empty country code means Syria.
      const countryResult = (group.fields.country_code ?? '').trim()
        ? validateImportCountryCode(group.fields.country_code ?? '')
        : ({ ok: true, callingCode: '963', iso: 'SY' } as const);
      let phone: Extract<ReturnType<typeof validateImportRecipientPhone>, { ok: true }> | null = null;
      if (!countryResult.ok) {
        problem(countryResult.message, 'country_code');
      } else {
        const phoneResult = validateImportRecipientPhone(group.fields.recipient_phone ?? '', countryResult.iso);
        if (phoneResult.ok) phone = phoneResult;
        else problem(phoneResult.message, 'recipient_phone');
      }

      const paymentRaw = group.fields.payment_method ?? '';
      const paymentResult = matchImportPaymentMethod(paymentRaw);
      if (!paymentResult.ok) {
        problem(paymentResult.message, 'payment_method');
      } else if (paymentResult.corrected) {
        order.corrections.push({
          rowNumber: firstRow,
          field: 'payment_method',
          from: paymentRaw.trim(),
          to: PAYMENT_LABEL[paymentResult.value],
        });
      }

      // M2-04: names that got around the drop-downs are matched under their parent only.
      const address = matchImportAddress(
        {
          governorate: group.fields.governorate,
          city: group.fields.city,
          neighborhood: group.fields.neighborhood,
        },
        picksByRow.get(firstRow),
      );
      for (const field of IMPORT_ADDRESS_FIELDS) {
        const cell = address[field];
        if (cell.status === 'corrected' || cell.status === 'chosen') {
          order.corrections.push({ rowNumber: firstRow, field, from: cell.input, to: cell.value });
        } else if (cell.status === 'suggested' || cell.status === 'choose') {
          order.choices.push({ rowNumber: firstRow, field, input: cell.input, kind: cell.status, options: cell.options });
        } else if (cell.status === 'error') {
          problem(cell.message, field);
        }
      }

      // M2-08: the street is optional (empty cell, number cell or short text are all fine).
      let delivery: Awaited<ReturnType<typeof resolveOmsDeliveryLocation>> | null = null;
      if (address.resolved) {
        const place = { ...address.resolved, street: group.fields.street };
        delivery =
          (preview ? checkOmsDeliveryLocationLocally(place) : null) ??
          (await resolveOmsDeliveryLocation(this.geo, place));
        if (!delivery.complete || !delivery.city || !delivery.district || !delivery.addressLine1) {
          const reasons = Object.entries(delivery.reasons);
          if (reasons.length === 0) problem('The address could not be located.', 'address');
          for (const [field, message] of reasons) problem(message, field);
          delivery = null;
        }
      }

      const lines: Array<{ productId: string; requestedQuantity: number; unitPrice?: number }> = [];
      const seenProductIds = new Set<string>();
      for (const line of group.lines) {
        // product_name is documentation-only — intentionally ignored.
        const sku = line.values.sku?.trim() ?? '';
        const product = sku ? skuToProduct.get(sku.toUpperCase()) : undefined;
        if (!sku) {
          problem('Product SKU is required.', 'sku', line.rowNumber);
        } else if (!product) {
          problem(
            `Unknown SKU "${sku}". SKU must match a product registered for your company exactly.`,
            'sku',
            line.rowNumber,
          );
        } else if (seenProductIds.has(product.id)) {
          problem(`Duplicate SKU "${sku}" in the same order. Each product can only appear once.`, 'sku', line.rowNumber);
        }

        let quantity: number | null = null;
        const qtyResult = validateImportPositiveQuantity(line.values.quantity ?? '', 'Quantity');
        if (!qtyResult.ok) {
          problem(qtyResult.message, 'quantity', line.rowNumber);
        } else if (product) {
          try {
            assertDiscreteUomPositiveIntegerQuantity(product.uom, qtyResult.value, 'Quantity');
            quantity = qtyResult.value;
          } catch (err: unknown) {
            problem(err instanceof Error ? err.message : 'Invalid quantity for product UOM.', 'quantity', line.rowNumber);
          }
        }

        // D-159: a prepaid order has no amount, so its price may stay empty.
        const priceRaw = line.values.unit_price ?? '';
        const noPrice = paymentResult.ok && paymentResult.value === 'PREPAID' && !priceRaw.trim();
        const priceResult = noPrice ? ({ ok: true, value: undefined } as const) : validateImportUnitPrice(priceRaw, currency);
        if (!priceResult.ok) problem(priceResult.message, 'unit_price', line.rowNumber);
        else if (currency === 'SYP_NEW' && quantity !== null && !isWholeLira(new Prisma.Decimal(priceResult.value ?? 0).mul(quantity))) {
          problem('Quantity x price must be a whole number of lira. / الكمية × السعر يجب أن يكون عدداً صحيحاً بالليرة.', 'unit_price', line.rowNumber);
        }

        if (product && !seenProductIds.has(product.id) && quantity !== null && priceResult.ok) {
          lines.push({ productId: product.id, requestedQuantity: quantity, unitPrice: priceResult.value });
        }
        if (product) seenProductIds.add(product.id);
      }
      if (group.lines.length === 0) problem('Order must contain at least one product line.', 'sku');

      if (order.problems.length > 0) {
        order.status = 'error';
        continue;
      }

      // M2-04: without a ref, an order with the same phone, products and ship day may be a repeat.
      if (!orderRef && phone && shipDate) {
        const similar = await this.omsOrders.findPossibleDuplicateOrders(user, companyId, {
          recipientPhone: phone.e164,
          requiredShipDate: shipDate,
          productIds: lines.map((l) => l.productId),
        });
        if (similar.length > 0) {
          const numbers = similar.map((s) => s.orderNumber);
          order.warnings.push({
            code: 'possible_duplicate',
            message: `Possible duplicate of ${numbers.join(', ')}: same phone, products and ship day. It will still be imported.`,
            orderNumbers: numbers,
          });
        }
      }

      if (order.choices.length > 0 || !delivery || !phone || !shipDate || !nameResult.ok || !paymentResult.ok) {
        order.status = 'needs_choice';
        continue;
      }

      order.payload = {
        companyId,
        requiredShipDate: shipDate,
        recipientName: nameResult.value,
        recipientPhone: phone.e164,
        shippingPhoneCountry: phone.shippingPhoneCountry,
        city: delivery.city!,
        district: delivery.district!,
        addressLine1: delivery.addressLine1!,
        addressLine2: delivery.addressLine2 ?? undefined,
        notes: group.fields.notes || undefined,
        storeChannel: group.fields.store_channel || undefined,
        paymentMethod: paymentResult.value,
        currency: outsideCode(currency),
        externalReference: orderRef ?? undefined,
        clientReference: orderRef ?? undefined,
        shippingReceiverLat: delivery.lat ?? undefined,
        shippingReceiverLng: delivery.lng ?? undefined,
        lines: lines.map((l) => ({
          productId: l.productId,
          requestedQuantity: l.requestedQuantity,
          unitPrice: l.unitPrice,
        })),
      };
    }

    return { companyId, totalRows: dataRows.length, orders };
  }
}

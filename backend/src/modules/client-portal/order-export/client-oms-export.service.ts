import { BadRequestException, Injectable } from '@nestjs/common';
import { OmsOrderStatus } from '@prisma/client';

import { ClientPrincipal } from '../../../common/auth/client-principal.types';
import { shownCode } from '../../../common/money/currency-totals';
import { withShopFees, type ShippingFeeState } from '../../../common/money/shipping-fee-view';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { rowsToCsv } from '../../oms/oms-orders-csv.util';
import { ClientOmsOrdersService } from '../oms/client-oms-orders.service';
import { ClientOmsOrdersExportDto } from '../oms/dto/bulk-confirm-client-oms-orders.dto';
import { exportProductNames, exportProductWeights } from '../../oms/order-export-product-cells';
import { buildExcelBuffer } from '../../../common/utils/excel-export.util';
import {
  CLIENT_OMS_EXPORT_COLUMNS,
  headerLabels,
  orderedColumnIds,
} from './client-order-export.columns';

const MAX_ROWS = 10_000;

const STATE_TEXT: Record<ShippingFeeState, { ar: string; en: string }> = {
  estimate: { ar: 'تقديري', en: 'Estimate' },
  final: { ar: 'نهائي', en: 'Final' },
  at_settlement: { ar: 'يُحسب عند التسوية', en: 'Calculated at the settlement' },
};

/** With SYP orders in the file, an amount has its state and its currency beside it, also when they were not ticked. */
function withLiraColumns(columnIds: string[], orders: readonly object[]): string[] {
  if (!orders.some((o) => 'shippingFeeState' in o)) return columnIds;
  const out = columnIds.filter((id) => id !== 'shipping_fee_state');
  const fee = out.indexOf('shipping_fee');
  if (fee >= 0) out.splice(fee + 1, 0, 'shipping_fee_state');
  if (!out.includes('currency') && (fee >= 0 || out.includes('cod_amount'))) out.push('currency');
  return out;
}

function cell(order: Record<string, unknown>, id: string, arabic: boolean): string {
  switch (id) {
    case 'order_number':
      return String(order.orderNumber ?? '');
    case 'status':
      return String(order.status ?? '');
    case 'external_order_id':
      return String(order.externalReference ?? order.clientReference ?? '');
    case 'recipient_name':
      return String(order.recipientName ?? '');
    case 'recipient_phone':
      return String(order.recipientPhone ?? '');
    case 'city':
      return String(order.city ?? '');
    case 'district':
      return String(order.district ?? '');
    case 'address':
      return String(order.addressLine1 ?? order.destinationAddress ?? '');
    case 'required_ship_date':
      return order.requiredShipDate
        ? new Date(String(order.requiredShipDate)).toISOString().slice(0, 10)
        : '';
    case 'cod_amount':
      return order.codAmount != null ? String(Number(order.codAmount)) : '';
    case 'shipping_fee':
      return order.shippingFee != null ? String(Number(order.shippingFee)) : '';
    case 'shipping_fee_state':
      return STATE_TEXT[order.shippingFeeState as ShippingFeeState]?.[arabic ? 'ar' : 'en'] ?? '';
    case 'product_name':
      return exportProductNames(order.lines);
    case 'product_weight':
      return exportProductWeights(order.lines);
    case 'currency':
      return shownCode(order.currency as string | null);
    case 'payment_method':
      return String(order.paymentMethod ?? '');
    case 'warehouse_status':
      return String(order.warehouseStatus ?? '');
    case 'incomplete':
      return order.needsInformation ? 'yes' : 'no';
    case 'created_at':
      return order.createdAt ? new Date(String(order.createdAt)).toISOString() : '';
    case 'out_for_delivery_at':
      return order.outForDeliveryAt
        ? new Date(String(order.outForDeliveryAt)).toISOString()
        : '';
    case 'delivered_at':
      return order.deliveredAt
        ? new Date(String(order.deliveredAt)).toISOString().slice(0, 10)
        : '';
    case 'notes':
      return String(order.notes ?? '');
    default:
      return '';
  }
}

@Injectable()
export class ClientOmsExportService {
  constructor(
    private readonly oms: ClientOmsOrdersService,
    private readonly prisma?: PrismaService,
  ) {}

  /** The orders as the shop reads them, and the columns that belong to them. */
  private async load(client: ClientPrincipal, dto: ClientOmsOrdersExportDto) {
    const chosen = orderedColumnIds(CLIENT_OMS_EXPORT_COLUMNS, dto.columnIds);
    if (chosen.length === 0) {
      throw new BadRequestException('Select at least one valid export column.');
    }
    const page = await this.oms.listForExport(client, this.buildExportQuery(dto), { maxRows: MAX_ROWS, ids: dto.ids });
    const items = await withShopFees(this.prisma, page.items);
    return { items, truncated: page.truncated, columnIds: withLiraColumns(chosen, items) };
  }

  columns() {
    return CLIENT_OMS_EXPORT_COLUMNS;
  }

  private buildExportQuery(dto: ClientOmsOrdersExportDto) {
    return {
      orderSearch: dto.orderSearch,
      status: dto.status as OmsOrderStatus | undefined,
      storeChannel: dto.storeChannel,
      customer: dto.customer,
      phone: dto.phone,
      city: dto.city,
      carrier: dto.carrier,
      startOrderNo: dto.startOrderNo,
      endOrderNo: dto.endOrderNo,
      totalOp: dto.totalOp as any,
      totalValue: dto.totalValue,
      operationalStage: dto.operationalStage as any,
      createdFrom: dto.createdFrom,
      createdTo: dto.createdTo,
      dateMode: dto.dateMode,
      failedAttempt: dto.failedAttempt,
    };
  }

  async exportCsv(client: ClientPrincipal, dto: ClientOmsOrdersExportDto) {
    const { items, truncated, columnIds } = await this.load(client, dto);

    const arabic = Boolean(dto.arabicHeaders);
    const headers = headerLabels(CLIENT_OMS_EXPORT_COLUMNS, columnIds, arabic);
    const rows = items.map((order) =>
      columnIds.map((id) => cell(order as unknown as Record<string, unknown>, id, arabic)),
    );
    const stamp = new Date().toISOString().slice(0, 10);
    return {
      filename: `oms-orders-${stamp}.csv`,
      body: rowsToCsv(headers, rows),
      rowCount: items.length,
      truncated,
    };
  }

  async exportXlsx(client: ClientPrincipal, dto: ClientOmsOrdersExportDto) {
    const { items, truncated, columnIds } = await this.load(client, dto);

    const arabic = Boolean(dto.arabicHeaders);
    const headers = headerLabels(CLIENT_OMS_EXPORT_COLUMNS, columnIds, arabic);

    const rows = items.map((order) => {
      const record: Record<string, unknown> = {};
      for (const id of columnIds) {
        record[id] = cell(order as unknown as Record<string, unknown>, id, arabic);
      }
      return record;
    });

    const stamp = new Date().toISOString().slice(0, 10);
    const statusCounts = items.reduce<Record<string, number>>((acc, o) => {
      const s = String(o.status ?? '—');
      acc[s] = (acc[s] ?? 0) + 1;
      return acc;
    }, {});
    const statusSummary = Object.entries(statusCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([s, n]) => `${s}: ${n}`)
      .join('  |  ');
    const buffer = await buildExcelBuffer({
      sheetName: 'Online Orders',
      title: 'Online Orders Export',
      columns: columnIds.map((id, idx) => ({ header: headers[idx] ?? id, key: id })),
      rows,
      isRtl: arabic,
      summary: [
        { label: 'Total Orders', value: items.length },
        { label: 'By Status', value: statusSummary || '—' },
        { label: 'Export Date', value: stamp },
      ],
    });

    return {
      filename: `oms-orders-${stamp}.xlsx`,
      buffer,
      rowCount: items.length,
      truncated,
    };
  }
}

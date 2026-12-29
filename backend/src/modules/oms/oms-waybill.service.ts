import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PdfService } from '../../pdf/pdf.service';
import { AuthPrincipal } from '../../common/auth/current-user.types';
import { OmsWaybillData, OmsWaybillItem, OmsWaybillPartInfo } from './oms-order.types';
import { PDFDocument } from 'pdf-lib';
import * as XLSX from 'xlsx';

import { currencyText, parseOrderCurrency, storedCurrency } from '../../common/money/order-currency';
import {
  labelCarrierAwb,
  waybillEligibility,
  waybillSkipMessage,
  WAYBILL_SKIP_TEXT,
  type WaybillSkipReason,
} from './oms-label-ready';
import { waybillAddressText, waybillDistrictText, waybillNotesText } from './oms-waybill-address';
import { esc, fontFace as cairoFontFace } from './oms-instruction-sheet';

/** Every user-controlled value placed into the waybill HTML goes through this. */
const h = (value: unknown): string => esc(String(value ?? ''));

/**
 * M2-05: the full address can be long (the longest real street is 546 characters). Owner 2026-12-13:
 * it is printed in full (no line limit, no "…"); long words without spaces wrap; long text is set a
 * little smaller. The label makes room for it (LABEL_FIT_SCRIPT).
 */
const addressStyle = (text: string): string =>
  [
    `font-size: ${text.length > 120 ? 8 : 9}px`,
    'color: #475569',
    'margin-top: 0.4mm',
    'padding-right: 4mm',
    'line-height: 1.3',
    'overflow-wrap: anywhere',
    'word-break: break-word',
    'unicode-bidi: plaintext',
  ].join('; ');

/**
 * Owner 2026-12-13: nothing on a label may be clipped or dropped. Runs in Chromium after the fonts load
 * (PdfService calls window.__beforePrint) and measures each 100 × 150 mm label: if its content is taller,
 * it first tightens spacing and the QR size (text never gets smaller), then moves the last product rows,
 * then the notes, to a continuation label of the same order ("تابع", numbered 1/n). A label that still
 * does not fit (absurd content) is scaled down as a whole, never cut.
 */
const LABEL_FIT_SCRIPT = `
(function () {
  function over(w) { return w.scrollHeight > w.clientHeight + 1; }
  function make(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }
  function continuation(sec, w) {
    var s = sec.cloneNode(false);
    var cw = make('div', 'waybill fit-1 cont');
    cw.setAttribute('data-label', w.getAttribute('data-label') || '');
    var head = make('div', 'cont-head');
    head.appendChild(make('div', 'cont-title', 'بوليصة شحن — تابع <span class="cont-en">Continued</span>'));
    var no = make('div', 'cont-order');
    no.textContent = w.getAttribute('data-order') || '';
    head.appendChild(no);
    head.appendChild(make('div', 'cont-page page-no')).setAttribute('data-page', '');
    cw.setAttribute('data-order', w.getAttribute('data-order') || '');
    cw.appendChild(head);
    s.appendChild(cw);
    sec.parentNode.insertBefore(s, sec.nextSibling);
    return { sec: s, w: cw };
  }
  window.__beforePrint = function () {
    var sections = Array.prototype.slice.call(document.querySelectorAll('section.label'));
    for (var i = 0; i < sections.length; i++) {
      var sec = sections[i];
      var w = sec.querySelector('.waybill');
      if (!w || !over(w)) continue;
      for (var step = 1; step <= 2 && over(w); step++) w.classList.add('fit-' + step);
      if (!over(w)) continue;
      // A continuation label keeps what it was given (at least one product row, its notes): handing
      // everything on again would create labels forever. If even that is too tall, it is scaled below.
      var isCont = w.classList.contains('cont');
      var keep = isCont ? 1 : 0;
      var tbody = w.querySelector('.items tbody');
      var rows = tbody ? Array.prototype.slice.call(tbody.querySelectorAll('tr.item-row')) : [];
      var moved = [];
      var marker = null;
      var mark = function () {
        marker.firstChild.textContent = '+' + moved.length + ' في البوليصة التالية · continued on the next label';
      };
      if (rows.length > keep) {
        // The marker is in place (with its text) while rows are measured, so it is counted too.
        marker = make('tr', 'cont-row', '<td colspan="4"></td>');
        tbody.appendChild(marker);
        while (over(w) && rows.length > keep) {
          var r = rows.pop();
          moved.unshift(r);
          tbody.removeChild(r);
          mark();
        }
      }
      var notes = null;
      if (over(w) && !isCont) {
        notes = w.querySelector('[data-fit="notes"]');
        if (notes) {
          var note = make('div', 'cont-note', 'الملاحظات في البوليصة التالية · notes continue on the next label');
          notes.parentNode.replaceChild(note, notes);
          // With the notes moved, the products that fit again come back to this label.
          while (marker && moved.length) {
            var back = moved.shift();
            tbody.insertBefore(back, marker);
            // Bringing back the last one: the "continued" row is not needed any more, measure without it.
            if (!moved.length) marker.style.display = 'none';
            mark();
            if (over(w)) { tbody.removeChild(back); moved.unshift(back); marker.style.display = ''; mark(); break; }
          }
        }
      }
      if (marker && !moved.length) tbody.removeChild(marker);
      if (moved.length || notes) {
        var next = continuation(sec, w);
        if (notes) next.w.appendChild(notes);
        if (moved.length) {
          var items = w.querySelector('.items');
          var block = make('div', 'items');
          var title = items.querySelector('.items-head');
          if (title) block.appendChild(title.cloneNode(true));
          var table = make('table', 'items-table');
          var thead = items.querySelector('thead');
          if (thead) table.appendChild(thead.cloneNode(true));
          var tb = make('tbody');
          moved.forEach(function (row) { tb.appendChild(row); });
          table.appendChild(tb);
          block.appendChild(table);
          next.w.appendChild(block);
        }
        sections.splice(i + 1, 0, next.sec);
      }
      if (over(w)) {
        var f = w.clientHeight / w.scrollHeight;
        w.style.zoom = String(f);
        w.style.width = (100 / f) + 'mm';
        w.style.height = (150 / f) + 'mm';
      }
    }
    var groups = {};
    Array.prototype.forEach.call(document.querySelectorAll('.waybill[data-label]'), function (w) {
      var key = w.getAttribute('data-label');
      (groups[key] = groups[key] || []).push(w);
    });
    Object.keys(groups).forEach(function (key) {
      var list = groups[key];
      if (list.length < 2) return;
      list.forEach(function (w, k) {
        var p = w.querySelector('[data-page]');
        if (p) p.textContent = (k + 1) + '/' + list.length;
      });
    });
  };
})();
`;

import { BABEL_EXPRESS_CODE, SENA_EXPRESS_CODE, SILA_SY_CODE } from '../shipping/shipping.constants';
import { resolveShippingCarrierName } from '../shipping/shipping-carrier-resolver';
import {
  ACTIVE_CARRIER_SHIPMENT_WHERE,
  isAwbPendingReassignment,
} from '../shipping/shipping-lifecycle.util';
import {
  extractSilaCarrierAwb,
  isSilaPlatformIdentifier,
} from '../shipping/providers/sila-sy/sila-identifiers';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const QRCode = require('qrcode');

async function qrCodePngDataUri(text: string): Promise<string> {
  if (!text) return '';
  try {
    return await QRCode.toDataURL(text, {
      margin: 0,
      width: 320,
      color: { dark: '#0f172a', light: '#ffffff' },
    });
  } catch (err) {
    console.warn('Failed to generate QR code data URI:', err);
    return '';
  }
}

@Injectable()
export class OmsWaybillService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pdfService: PdfService,
  ) {}

  /**
   * Carrier field on the EMDAD waybill. Sila's cargo id, tracking token, and SL- waybill
   * are never shown here. A missing final-carrier AWB stays empty so the label can say pending.
   */
  private resolveCarrierAwb(
    shipment: {
      providerCode?: string | null;
      trackingNumber?: string | null;
      externalAwb?: string | null;
      rawResultMeta?: unknown;
    } | null,
  ): string | undefined {
    // Shared with the waybill rule (M2-07), so the PDF and the "can print" answer never disagree.
    return labelCarrierAwb(shipment);
  }

  /**
   * Resolves Babel Express package part barcodes from the active carrier shipment.
   * Treats partBarcodes as authoritative package-level identifiers.
   * Validates array format, non-emptiness, and distinctness.
   * Detects duplicate or malformed entries and handles them explicitly.
   * If a multi-part shipment is missing partBarcodes, throws an actionable error.
   */
  resolveBabelParts(shipment: {
    providerCode?: string | null;
    trackingNumber?: string | null;
    externalAwb?: string | null;
    rawResultMeta?: unknown;
    provider?: { code?: string } | null;
  } | null): {
    isBabel: boolean;
    mainAwb?: string;
    partBarcodes?: string[];
  } {
    if (!shipment) return { isBabel: false };
    const providerCode = (shipment.providerCode || shipment.provider?.code || '').trim().toUpperCase();
    if (providerCode !== BABEL_EXPRESS_CODE && providerCode !== SENA_EXPRESS_CODE) {
      return { isBabel: false };
    }

    const meta =
      shipment.rawResultMeta && typeof shipment.rawResultMeta === 'object'
        ? (shipment.rawResultMeta as Record<string, any>)
        : null;

    const rawBarcodes = meta?.partBarcodes ?? meta?.raw?.partBarcodes;
    const partsMeta = meta?.parts ?? meta?.raw?.parts;
    const hasMultiplePartsInMeta = Array.isArray(partsMeta) && partsMeta.length > 1;

    const mainAwb =
      shipment.trackingNumber?.trim() ||
      shipment.externalAwb?.trim() ||
      (typeof meta?.awb === 'string' ? meta.awb.trim() : undefined) ||
      (typeof meta?.raw?.awb === 'string' ? meta.raw.awb.trim() : undefined);

    if (rawBarcodes !== undefined && rawBarcodes !== null) {
      if (!Array.isArray(rawBarcodes)) {
        throw new BadRequestException('Malformed partBarcodes in Babel Express shipment: expected an array.');
      }
      if (rawBarcodes.length === 0) {
        throw new BadRequestException('Babel Express shipment returned an empty partBarcodes list.');
      }
      const cleanBarcodes: string[] = [];
      const seen = new Set<string>();
      for (let i = 0; i < rawBarcodes.length; i++) {
        const entry = rawBarcodes[i];
        if (typeof entry !== 'string' || !entry.trim()) {
          throw new BadRequestException(`Babel shipment contains an invalid or empty part barcode at index ${i}.`);
        }
        const trimmed = entry.trim();
        if (seen.has(trimmed)) {
          throw new BadRequestException(`Duplicate part barcode detected in Babel shipment: "${trimmed}".`);
        }
        seen.add(trimmed);
        cleanBarcodes.push(trimmed);
      }
      return { isBabel: true, mainAwb, partBarcodes: cleanBarcodes };
    }

    if (hasMultiplePartsInMeta) {
      throw new BadRequestException(
        'Babel Express shipment requires multi-part barcodes, but valid partBarcodes are unavailable.',
      );
    }

    return { isBabel: true, mainAwb, partBarcodes: undefined };
  }

  async getWaybillData(orderId: string, user: AuthPrincipal): Promise<OmsWaybillData> {
    const order = await this.prisma.omsOrder.findFirst({
      where: {
        id: orderId,
        ...(user.companyId ? { companyId: user.companyId } : {}),
      },
      include: {
        company: true,
        lines: {
          include: {
            product: true,
          },
        },
        outboundOrder: true,
      },
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    let carrierShipment = null;
    if (order.outboundOrderId) {
      carrierShipment = await this.prisma.carrierShipment.findFirst({
        where: {
          outboundOrderId: order.outboundOrderId,
          ...ACTIVE_CARRIER_SHIPMENT_WHERE,
        },
        orderBy: { createdAt: 'desc' },
        include: { provider: true },
      });
    }

    const origin = await this.prisma.shippingOriginAddress.findUnique({
      where: { id: 'default' },
    });
    return this.buildWaybillData(order, carrierShipment, origin);
  }

  /**
   * The one place that turns an order, its active carrier shipment and the origin address into
   * waybill data. The single label and the bulk loader both go through it, so they never differ.
   */
  private buildWaybillData(
    order: any,
    carrierShipment: any,
    origin: { street?: string | null; district?: string | null; city?: string | null } | null,
  ): OmsWaybillData {
    // M2-07: one rule for every waybill output (preview, single PDF, bulk and batch PDF).
    const waybill = waybillEligibility({
      status: order.status,
      outboundStatus: order.outboundOrder?.status,
      shippingMethod: order.shippingMethod,
      outboundShippingMethod: order.outboundOrder?.shippingMethod,
      activeShipment: carrierShipment,
    });
    // A carrier order between carriers (old shipment cancelled, new one not created yet) is not
    // an internal shipment, so it is never labelled as one.
    const awaitingCarrier =
      !carrierShipment &&
      (order.shippingMethod === 'carrier' || order.outboundOrder?.shippingMethod === 'carrier');

    let carrierName = awaitingCarrier ? 'بانتظار الناقل' : 'إمداد اكسبرس (داخلي)';
    let carrierLogoUrl: string | undefined = undefined;
    let isCarrierAwbFromApi = false;
    const carrierTrackingNumber = this.resolveCarrierAwb(carrierShipment);

    if (carrierShipment) {
      carrierName =
        resolveShippingCarrierName({
          carrier: order.carrier,
          shippingProviderCode:
            carrierShipment.providerCode ||
            order.outboundOrder?.shippingProviderCode ||
            order.shippingProviderCode,
          shippingServiceId: order.outboundOrder?.shippingServiceId || order.shippingServiceId,
          outboundOrder: {
            carrier: order.outboundOrder?.carrier,
            shippingProviderCode: order.outboundOrder?.shippingProviderCode,
            shippingServiceId: order.outboundOrder?.shippingServiceId,
            carrierShipments: [
              {
                status: carrierShipment.status,
                supersededAt: carrierShipment.supersededAt,
                providerCode: carrierShipment.providerCode,
                rawResultMeta: carrierShipment.rawResultMeta,
              },
            ],
          },
        }) || 'الناقل';
      carrierLogoUrl = undefined;
      isCarrierAwbFromApi = Boolean(carrierTrackingNumber);
    }

    const items: OmsWaybillItem[] = (order.lines || []).map((line: any) => ({
      id: line.id,
      name: line.product?.title || line.product?.name || 'منتج',
      sku: line.product?.sku || '—',
      quantity: Number(line.requestedQuantity ?? 1),
      price: Number(line.unitPrice ?? 0),
    }));

    const totalQuantity = items.reduce((sum: number, item: OmsWaybillItem) => sum + item.quantity, 0);

    const originHub = origin
      ? [origin.street, origin.district, origin.city].filter((part) => part && part.trim()).join('، ')
      : 'مستودع إمداد — حلب';
    const shipmentMeta =
      carrierShipment?.rawResultMeta && typeof carrierShipment.rawResultMeta === 'object'
        ? (carrierShipment.rawResultMeta as Record<string, unknown>)
        : null;
    const shipmentHubName = [shipmentMeta?.hub_name, shipmentMeta?.hubName]
      .find((value) => typeof value === 'string' && value.trim()) as string | undefined;
    const hub = shipmentHubName?.trim() || originHub;

    const internalWaybillNumber = order.orderNumber;
    const qrCodeData = order.orderNumber;

    let labelUrl: string | undefined = undefined;

    const babelParts = this.resolveBabelParts(carrierShipment);
    const hasBabelParts = babelParts.isBabel && Array.isArray(babelParts.partBarcodes) && babelParts.partBarcodes.length > 0;
    const partBarcodes = hasBabelParts ? babelParts.partBarcodes : undefined;
    const mainAwb = babelParts.mainAwb || carrierTrackingNumber;
    const partsInfo: OmsWaybillPartInfo[] | undefined = partBarcodes?.map((barcode, idx) => ({
      partIndex: idx + 1,
      partTotal: partBarcodes.length,
      partBarcode: barcode,
      mainAwb: mainAwb || '',
    }));

    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      internalWaybillNumber,
      carrierTrackingNumber,
      carrier: carrierName,
      carrierLogoUrl,
      isCarrierAwbFromApi,
      shippingMethod: carrierShipment || awaitingCarrier ? 'carrier' : 'manual',
      waybill,
      shippingProviderCode:
        carrierShipment?.providerCode ||
        order.outboundOrder?.shippingProviderCode ||
        order.shippingProviderCode ||
        null,
      createdAt: order.createdAt.toISOString(),
      qrCodeData,
      company: {
        id: order.company.id,
        name: order.company.name,
        tradeName: (order.company as any).tradeName || undefined,
        logoUrl: (order.company as any).logoUrl || undefined,
      },
      recipient: {
        name: order.recipientName || 'عميل',
        phone: order.recipientPhone || '—',
        city: order.city || '—',
        district: waybillDistrictText(order),
        address: waybillAddressText(order),
        instructions: waybillNotesText(order),
      },
      sender: {
        name: (order.company as any).tradeName || order.company.name,
        phone: (order.company as any).contactPhone || '',
        hub,
      },
      financials: {
        codAmount: order.paymentMethod === 'PREPAID' ? null : Number(order.codAmount ?? 0),
        currency: paperCurrency(order.currency) ?? 'USD',
        // D-182: no waybill prints this, and on a lira order it is a dollar price.
        shippingFee: order.currency === 'SYP_NEW' ? undefined : Number(order.shippingFee ?? 0),
        paymentMethod: order.paymentMethod || 'COD',
        total: Number(order.subtotal ?? 0),
        recipientShippingFee: waybillRecipientShippingFee(order, carrierShipment),
      },
      items,
      totalQuantity,
      labelUrl,
      mainAwb,
      partBarcodes,
      parts: partsInfo,
      partIndex: hasBabelParts ? 1 : undefined,
      partTotal: hasBabelParts ? partBarcodes!.length : undefined,
      partBarcode: hasBabelParts ? partBarcodes![0] : undefined,
    };
  }

  async generateWaybillPdf(orderId: string, user: AuthPrincipal): Promise<{
    buffer: Buffer;
    filename: string;
  }> {
    const data = await this.getWaybillData(orderId, user);
    if (!data.waybill.printable && data.waybill.reason) {
      throw new BadRequestException(
        `No waybill for ${data.orderNumber}: ${waybillSkipMessage(data.waybill.reason)}`,
      );
    }
    return this.renderWaybillPdf(data);
  }

  private async renderWaybillPdf(data: OmsWaybillData): Promise<{ buffer: Buffer; filename: string }> {
    if (data.partBarcodes && data.partBarcodes.length > 0) {
      const merged = await PDFDocument.create();
      for (let i = 0; i < data.partBarcodes.length; i++) {
        const barcode = data.partBarcodes[i];
        const partData: OmsWaybillData = {
          ...data,
          partIndex: i + 1,
          partTotal: data.partBarcodes.length,
          partBarcode: barcode,
          mainAwb: data.mainAwb || data.carrierTrackingNumber,
        };
        const html = await this.labelHtml(partData);
        const pageBuffer = await this.pdfService.renderHtml(html, {
          width: '100mm',
          height: '150mm',
          margin: { top: '0', bottom: '0', left: '0', right: '0' },
          preferCSSPageSize: true,
        });
        const sourceDoc = await PDFDocument.load(pageBuffer);
        const copied = await merged.copyPages(sourceDoc, sourceDoc.getPageIndices());
        for (const p of copied) merged.addPage(p);
      }
      return {
        buffer: Buffer.from(await merged.save()),
        filename: `waybill-${data.orderNumber}.pdf`,
      };
    }

    const html = await this.labelHtml(data);
    const buffer = await this.pdfService.renderHtml(html, {
      width: '100mm',
      height: '150mm',
      margin: { top: '0', bottom: '0', left: '0', right: '0' },
      preferCSSPageSize: true,
    });
    return { buffer, filename: `waybill-${data.orderNumber}.pdf` };
  }

  /**
   * Label CSS that does not depend on how many products the label has. Shared by the single
   * label document and the combined document (one copy of it in either).
   */
  private static readonly LABEL_BASE_CSS = `
            * { box-sizing: border-box; margin: 0; padding: 0; }
            .waybill {
              width: 100mm; height: 150mm;
              border: 1.5px solid #14532d; border-radius: 4px;
              background: #fff;
              display: flex; flex-direction: column;
              overflow: hidden;
            }
            /* Owner 2026-12-13: no block is squeezed (that clipped addresses and hid product rows);
               a label that is too tall is fitted by LABEL_FIT_SCRIPT instead. */
            .waybill > * { flex-shrink: 0; }
            /* A word with no spaces (long SKU, product name, street) wraps instead of widening the label. */
            .waybill { overflow-wrap: anywhere; }
            table.items-table { table-layout: fixed; }
            table.items-table td { overflow-wrap: anywhere; word-break: break-word; }
            /* Headers and numbers (row #, quantity) are never broken onto two lines. */
            table.items-table th, table.items-table tr.item-row td:first-child, table.items-table tr.item-row td:last-child { overflow-wrap: normal; word-break: keep-all; white-space: nowrap; }
            .cont-note { font-size: 8px; font-weight: 800; color: #14532d; background: #dcfce7; border-radius: 3px; padding: 0.6mm 1.5mm; text-align: center; }
            .waybill.fit-1 { gap: 1.1mm; padding: 1.4mm; }
            .waybill.fit-1 .qr-row .qr-card { height: 29mm; }
            .waybill.fit-1 .section-body { padding: 0.9mm 1.4mm; }
            .waybill.fit-1 table.items-table th, .waybill.fit-1 table.items-table td { padding: 0.5mm 0.8mm; }
            .waybill.fit-2 .qr-row .qr-card { height: 26mm; }
            .waybill.fit-2 .section-hdr { padding: 0.6mm 1.6mm; }
            .waybill.fit-2 .footer-row { padding-top: 0.6mm; }
            .page-no:empty { display: none; }
            .page-no { font-weight: 900; }
            tr.cont-row td { text-align: center; font-weight: 800; color: #14532d; background: #dcfce7; font-size: 8.5px; }
            .cont-head {
              display: flex; justify-content: space-between; align-items: center; gap: 2mm;
              border-bottom: 2px solid #14532d; padding-bottom: 1mm;
            }
            .cont-title { font-size: 12px; font-weight: 900; color: #14532d; }
            .cont-en { font-size: 8px; font-weight: 700; color: #166534; }
            .cont-order { font-family: monospace; font-size: 11px; font-weight: 900; color: #0f172a; }
            .section-hdr {
              background: #14532d; color: #ffffff;
              padding: 1mm 1.8mm; font-weight: 800; font-size: 9px;
              display: flex; align-items: center; gap: 1.2mm;
            }
            .section-body { background: #f0fdf4; font-size: 9.5px; }
            .qr-row { flex: 0 0 auto; display: flex; align-items: stretch; gap: 1.6mm; }
            .qr-card {
              display: flex; flex-direction: column; align-items: center;
              border: 1.5px solid #14532d; border-radius: 4px; padding: 1mm;
              background: #fff; text-align: center; min-width: 0;
            }
            .qr-card.qr-placeholder { border-style: dashed; background: #f0fdf4; justify-content: center; }
            .qr-title { font-size: 8px; font-weight: 800; color: #14532d; line-height: 1.1; }
            .qr-number { font-family: monospace; font-weight: 900; font-size: 7.5px; color: #0f172a; margin-top: 0.2mm; word-break: break-all; }
            .qr-head {
              width: 100%; flex: 0 0 auto;
              display: flex; flex-direction: column; align-items: center; justify-content: flex-start;
              min-height: 6.5mm;
            }
            /* The QR fills the room its card has left under the title (up to 24 mm), so it never runs
               over the card's border whatever the card height (normal, fitted, part label). */
            .qr-slot {
              flex: 1 1 0; min-height: 0; width: 100%;
              display: flex; align-items: center; justify-content: center;
            }
            .qr-slot img { height: 100%; max-height: 24mm; width: auto; aspect-ratio: 1 / 1; object-fit: contain; display: block; }
            .qr-awb-line {
              width: 100%; flex: 0 0 auto;
              font-size: 7.5px; font-weight: 700; color: #334155;
              margin-top: 0.3mm; line-height: 1.1;
              display: flex; align-items: center; justify-content: center; gap: 1mm;
            }
            .qr-awb-num {
              font-family: monospace; font-weight: 900; font-size: 8px; color: #0f172a;
            }
            .manual-fill {
              width: 100%; height: 100%;
              display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1.5mm;
              padding: 2mm;
            }
            .manual-ar { font-size: 16px; font-weight: 900; color: #14532d; line-height: 1.15; }
            .manual-en { font-size: 12px; font-weight: 800; color: #166534; line-height: 1.15; }
            .name-row { display: flex; flex-wrap: wrap; align-items: center; gap: 2mm; }
            .name-row .phone { direction: ltr; unicode-bidi: embed; font-family: monospace; font-weight: 700; }
            .items { flex: 0 0 auto; }
            table.items-table { width: 100%; border-collapse: collapse; font-size: 9.5px; }
            table.items-table th, table.items-table td { border: 1px solid #cbd5e1; text-align: right; }
            table.items-table th { background: #14532d; color: #ffffff; font-weight: 800; font-size: 8px; text-align: center; }
            .footer-row {
              flex: 0 0 auto; margin-top: auto;
              display: flex; justify-content: space-between; align-items: center;
              border-top: 1px solid #bbf7d0; padding-top: 1.2mm; font-size: 8px; color: #64748b;
            }`;

  /** The few sizes that change with the number of products on the label (one SKU vs several). */
  private static labelVariantCss(singleSku: boolean, scope: string): string {
    return `
            ${scope}.waybill { padding: ${singleSku ? '2mm' : '1.6mm'}; gap: ${singleSku ? '2.2mm' : '1.5mm'}; }
            ${scope}.section-body { padding: ${singleSku ? '1.4mm 1.8mm' : '1.2mm 1.6mm'}; }
            ${scope}.qr-row .qr-card { flex: 1 1 0; height: ${singleSku ? '34mm' : '32mm'}; }
            ${scope}table.items-table th, ${scope}table.items-table td { padding: ${singleSku ? '1.2mm 1.2mm' : '0.8mm 1mm'}; }`;
  }

  /** One label as a standalone document (single label, preview, layout checks). */
  async labelHtml(data: OmsWaybillData): Promise<string> {
    // The same document as the bulk print (one label in it), so one fitting rule serves both.
    return this.combinedLabelsHtml([await this.labelBody(data, false)], `بوليصة شحن - ${data.orderNumber}`);
  }

  /** Labels of these orders (each Babel / SENA part is its own label) as one printable document. */
  async combinedHtmlFor(data: OmsWaybillData[]): Promise<string> {
    const labels: Array<{ body: string; singleSku: boolean }> = [];
    for (const page of data.flatMap((d) => this.labelDataPages(d))) labels.push(await this.labelBody(page, true));
    return this.combinedLabelsHtml(labels);
  }

  /**
   * Many labels as ONE document: one style block, one Cairo @font-face, the logo once; each label
   * is its own 100 × 150 mm section that breaks to a new page (none after the last), so a long
   * label is cut inside its own page and can never run into the next one.
   */
  combinedLabelsHtml(labels: Array<{ body: string; singleSku: boolean }>, title = 'بوليصة شحن'): string {
    const logo = this.pdfService.logo;
    return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
  <head>
    <meta charset="utf-8" />
    <title>${h(title)}</title>
    <style>
      ${cairoFontFace}
      @page { size: 100mm 150mm; margin: 0; }
      html, body {
        width: 100mm;
        background: #fff; color: #0f172a;
        font-family: 'Cairo', Tahoma, "Segoe UI", sans-serif;
        line-height: 1.25;
        -webkit-print-color-adjust: exact; print-color-adjust: exact;
      }
      ${OmsWaybillService.LABEL_BASE_CSS}
      ${OmsWaybillService.labelVariantCss(true, '.lbl-one ')}
      ${OmsWaybillService.labelVariantCss(false, '.lbl-many ')}
      .label {
        display: block; width: 100mm; height: 150mm; overflow: hidden;
        background: #fff;
        break-after: page; page-break-after: always; break-inside: avoid;
      }
      .label.lbl-one { font-size: 9.5px; }
      .label.lbl-many { font-size: 10px; }
      .label:last-child { break-after: auto; page-break-after: auto; }
      ${logo ? `.emdad-logo { content: url(${logo}); }` : ''}
    </style>
  </head>
  <body>
${labels.map((l) => `<section class="label ${l.singleSku ? 'lbl-one' : 'lbl-many'}">${l.body}</section>`).join('\n')}
    <script>${LABEL_FIT_SCRIPT}</script>
  </body>
</html>`;
  }

  /**
   * The inside of one label (no <html>/<style>). `sharedLogo` makes the Emdad logo a CSS class
   * (the image is stored once in the combined document) instead of repeating its data URI.
   */
  private async labelBody(
    data: OmsWaybillData,
    sharedLogo: boolean,
  ): Promise<{ body: string; singleSku: boolean }> {
    const internalQrUri = await qrCodePngDataUri(data.qrCodeData);
    const isPartLabel = Boolean(data.partBarcode);
    const carrierQrPayload = data.partBarcode || data.carrierTrackingNumber || '';
    const carrierQrUri = carrierQrPayload
      ? await qrCodePngDataUri(carrierQrPayload)
      : '';

    const createdFormatted = new Date(data.createdAt).toISOString().split('T')[0];
    const emdadLogoUri = this.pdfService.logo;
    const prepaid = data.financials.paymentMethod === 'PREPAID';

    const icon = (path: string) =>
      `<svg viewBox="0 0 24 24" width="10" height="10" fill="#14532d" aria-hidden="true" style="flex-shrink:0;display:block;">${path}</svg>`;
    const iconOnDark = (path: string) =>
      `<svg viewBox="0 0 24 24" width="9" height="9" fill="#ffffff" aria-hidden="true" style="flex-shrink:0;display:block;">${path}</svg>`;
    const svg = {
      truck: icon('<path d="M3 7h11v8H3V7zm11 2h3.2L20 12.2V15h-6V9zM6.5 18a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zm10 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z"/>'),
      file: icon('<path d="M6 2h8l4 4v16H6V2zm8 1.5V7h3.5L14 3.5zM8 11h8v1.5H8V11zm0 3h8v1.5H8V14zm0 3h5v1.5H8V17z"/>'),
      calendar: icon('<path d="M7 2h2v2h6V2h2v2h3v18H4V4h3V2zm11 8H6v10h12V10z"/>'),
      clock: `<svg viewBox="0 0 24 24" width="18" height="18" fill="#14532d" aria-hidden="true"><path d="M12 2a10 10 0 1 0 .01 20.01A10 10 0 0 0 12 2zm1 5v4.6l3.2 1.9-1 1.6L11 12.6V7h2z"/></svg>`,
      box: icon('<path d="M12 2 3 7v10l9 5 9-5V7l-9-5zm0 2.3 6.2 3.4L12 11.2 5.8 7.7 12 4.3zM5 9.4l6 3.4v7.6l-6-3.3V9.4zm14 0v7.7l-6 3.3v-7.6l6-3.4z"/>'),
      user: iconOnDark('<path d="M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4zm0 2c-3.3 0-8 1.7-8 5v2h16v-2c0-3.3-4.7-5-8-5z"/>'),
      pin: icon('<path d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 14.5 9 2.5 2.5 0 0 1 12 11.5z"/>'),
      phone: icon('<path d="M6.6 3.2c.4-.4 1-.6 1.6-.4l2.1.7c.6.2 1 .8.9 1.4l-.3 2.2a1.3 1.3 0 0 1-.8 1l-1.2.5a11 11 0 0 0 5.5 5.5l.5-1.2c.2-.4.6-.7 1-.8l2.2-.3c.6-.1 1.2.3 1.4.9l.7 2.1c.2.6 0 1.2-.4 1.6l-1.5 1.5c-.4.4-1 .6-1.6.5C9.4 19.8 4.2 14.6 3.5 6.8c-.1-.6.1-1.2.5-1.6l1.6-2z"/>'),
      layers: iconOnDark('<path d="M12 2 2 7l10 5 10-5-10-5zm8 8.2-8 4-8-4V13l8 4 8-4V10.2zM4 15.2l8 4 8-4V18l-8 4-8-4v-2.8z"/>'),
      truckSm: iconOnDark('<path d="M3 7h11v8H3V7zm11 2h3.2L20 12.2V15h-6V9zM6.5 18a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zm10 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z"/>'),
      card: iconOnDark('<path d="M3 6h18v12H3V6zm2 3v2h14V9H5zm0 5h6v2H5v-2z"/>'),
      boxOpen: iconOnDark('<path d="M12 2 3 7v2l9 5 9-5V7L12 2zm0 2.2 6 3.3-6 3.3-6-3.3 6-3.3zM4 11.2V17l8 4.5 8-4.5v-5.8l-8 4.4-8-4.4z"/>'),
    };

    const carrierLogoHtml = data.carrierLogoUrl
      ? `<img src="${h(data.carrierLogoUrl)}" style="max-height: 22px; max-width: 70px; object-fit: contain; display: block;" />`
      : `<span style="font-weight: 800; font-size: 8.5px; color: #14532d;">${h(data.carrier)}</span>`;

    const hasCarrierQr = Boolean(carrierQrPayload && carrierQrUri);
    const items = Array.isArray(data.items) ? data.items : [];
    const singleSku = items.length <= 1;
    const internalSection = `
      <div class="qr-card">
        <div class="qr-head">
          <div class="qr-title">رقم بوليصة إمداد الداخلي</div>
          <div class="qr-number">${h(data.internalWaybillNumber)}</div>
        </div>
        <div class="qr-slot">${internalQrUri ? `<img src="${internalQrUri}" alt="QR" />` : ''}</div>
      </div>
    `;
    const awbSection = hasCarrierQr
      ? isPartLabel
        ? `
        <div class="qr-card">
          <div class="qr-head">
            <div class="qr-title">باركود الطرد لدى الناقل</div>
            <div class="qr-number">${h(data.partBarcode)}</div>
          </div>
          <div class="qr-slot"><img src="${carrierQrUri}" alt="Part QR" style="max-height: 20mm;" /></div>
          <div class="qr-awb-line">
            <span>AWB:</span> <span class="qr-awb-num">${h(data.mainAwb || data.carrierTrackingNumber)}</span>
          </div>
        </div>
      `
        : `
        <div class="qr-card">
          <div class="qr-head">
            <div class="qr-title">رقم التتبع لدى الناقل (AWB)</div>
            <div class="qr-number">${h(data.carrierTrackingNumber)}</div>
          </div>
          <div class="qr-slot"><img src="${carrierQrUri}" alt="QR" /></div>
        </div>
      `
      : data.shippingMethod === 'carrier'
        ? `
        <div class="qr-card qr-placeholder">
          <div class="manual-fill">
            <div class="manual-ar">بانتظار رقم الناقل</div>
            <div class="manual-en">Awaiting carrier QR</div>
          </div>
        </div>
      `
        : `
        <div class="qr-card qr-placeholder">
          <div class="manual-fill">
            <div class="manual-ar">شحن يدوي</div>
            <div class="manual-en">Manual Shipping</div>
          </div>
        </div>
      `;
    const body = `
          <div class="waybill" data-order="${h(data.orderNumber)}" data-label="${h(data.orderNumber)}${data.partIndex ? `#${data.partIndex}` : ''}">

            <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #14532d; padding-bottom: 1mm; flex: 0 0 auto;">
              <div style="background: #14532d; color: #ffffff; border-radius: 4px; padding: 1.2mm 2.5mm; text-align: center;">
                <div style="display: flex; align-items: center; justify-content: center; gap: 1.5mm;">
                  <span style="font-size: 13px; font-weight: 900; line-height: 1; color: #ffffff;">بوليصة شحن</span>
                  ${data.partIndex && data.partTotal ? `<span style="font-size: 8px; font-weight: 900; background: #86efac; color: #14532d; padding: 0.5mm 1.5mm; border-radius: 3px; line-height: 1;">طرد ${data.partIndex}/${data.partTotal}</span>` : ''}
                </div>
                <div style="font-size: 7px; font-weight: 700; letter-spacing: 1px; color: #ffffff; margin-top: 0.6mm;">SHIPPING WAYBILL <span class="page-no" data-page></span></div>
              </div>
              <div style="display: flex; align-items: center; gap: 2mm;">
                <div style="text-align: right;">
                  <div style="font-size: 16px; font-weight: 900; color: #14532d; letter-spacing: 0.4px; line-height: 1;">EMDAD</div>
                  <div style="font-size: 8px; font-weight: 700; color: #14532d; margin-top: 0.4mm;">مستودع إمداد</div>
                </div>
                ${emdadLogoUri ? (sharedLogo ? `<img class="emdad-logo" style="height: 9mm; width: auto; object-fit: contain;" alt="Emdad Logo" />` : `<img src="${emdadLogoUri}" style="height: 9mm; width: auto; object-fit: contain;" alt="Emdad Logo" />`) : ''}
              </div>
            </div>

            <div style="display: flex; align-items: stretch; border-bottom: 1.5px solid #14532d; flex: 0 0 auto;">
              <div style="flex: 1.2; padding: 0.8mm; border-left: 1px solid #14532d; text-align: center; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.6mm;">
                <div style="display: flex; align-items: center; gap: 1mm; font-size: 8px; color: #166534; font-weight: 700;">${svg.truck}<span>الناقل</span></div>
                ${carrierLogoHtml}
              </div>
              <div style="flex: 1.3; padding: 0.8mm; border-left: 1px solid #14532d; text-align: center; display: flex; flex-direction: column; align-items: center; justify-content: center;">
                <div style="display: flex; align-items: center; gap: 1mm; font-size: 8px; color: #166534; font-weight: 700; margin-bottom: 0.4mm;">${svg.file}<span>رقم الطلب</span></div>
                <div style="font-size: 10px; font-weight: 900; color: #0f172a; font-family: monospace;">${h(data.orderNumber)}</div>
              </div>
              <div style="flex: 1; padding: 0.8mm; ${data.partIndex && data.partTotal ? 'border-left: 1px solid #14532d;' : ''} text-align: center; display: flex; flex-direction: column; align-items: center; justify-content: center;">
                <div style="display: flex; align-items: center; gap: 1mm; font-size: 8px; color: #166534; font-weight: 700; margin-bottom: 0.4mm;">${svg.calendar}<span>تاريخ الإصدار</span></div>
                <div style="font-size: 9.5px; font-weight: 800; color: #0f172a;">${createdFormatted}</div>
              </div>
              ${data.partIndex && data.partTotal ? `
                <div style="flex: 1.1; padding: 0.8mm; text-align: center; display: flex; flex-direction: column; align-items: center; justify-content: center; background: #f0fdf4;">
                  <div style="display: flex; align-items: center; gap: 1mm; font-size: 8px; color: #166534; font-weight: 700; margin-bottom: 0.4mm;">${svg.box}<span>رقم الطرد</span></div>
                  <div style="font-size: 9.5px; font-weight: 900; color: #14532d;">طرد ${data.partIndex} من ${data.partTotal}</div>
                  <div style="font-size: 6.5px; font-weight: 700; color: #166534;">Part ${data.partIndex} of ${data.partTotal}</div>
                </div>
              ` : ''}
            </div>

            <!-- ═══ TRACKING CODES ═══ -->
            <div class="qr-row">
              ${internalSection}
              ${awbSection}
            </div>

            <!-- ═══ SENDER ═══ -->
            <div style="border: 1.5px solid #14532d; border-radius: 4px; overflow: hidden;">
              <div class="section-hdr">${svg.boxOpen}<span>المرسل (FROM)</span></div>
              <div class="section-body">
                <div class="name-row">
                  <span style="font-size: 11px; font-weight: 900; color: #0f172a;">${h(data.sender.name)}</span>
                  ${data.sender.phone ? `<span style="display:inline-flex;align-items:center;gap:1mm;font-size:10px;color:#0f172a;">${svg.phone}<span class="phone">${h(data.sender.phone)}</span></span>` : ''}
                </div>
                <div style="display: flex; align-items: flex-start; gap: 1.2mm; margin-top: 0.5mm; font-size: 9.5px; color: #334155;">${svg.pin}<span style="overflow-wrap: anywhere; unicode-bidi: plaintext;">${h(data.sender.hub)}</span></div>
              </div>
            </div>

            <!-- ═══ RECIPIENT ═══ -->
            <div style="border: 1.5px solid #14532d; border-radius: 4px; overflow: hidden;">
              <div class="section-hdr">${svg.user}<span>المستلم (TO)</span></div>
              <div class="section-body">
                <div class="name-row">
                  <span style="font-size: 11.5px; font-weight: 900; color: #0f172a;">${h(data.recipient.name)}</span>
                  <span style="display:inline-flex;align-items:center;gap:1mm;font-size:10px;color:#0f172a;">${svg.phone}<span class="phone">${h(data.recipient.phone)}</span></span>
                </div>
                <div style="display: flex; align-items: center; gap: 1.2mm; margin-top: 0.5mm; font-size: 9.5px; color: #334155;">
                  ${svg.pin}<span><strong>${h(data.recipient.city)}</strong>${data.recipient.district ? ` - ${h(data.recipient.district)}` : ''}</span>
                </div>
                ${data.recipient.address ? `<div data-waybill-address style="${addressStyle(data.recipient.address)}">${h(data.recipient.address)}</div>` : ''}
              </div>
            </div>

            <!-- ═══ NOTES ═══ -->
            ${data.recipient.instructions ? `
              <div data-fit="notes" style="border: 1.5px solid #14532d; border-radius: 4px; overflow: hidden;">
                <div class="section-hdr"><span>ملاحظات</span></div>
                <div class="section-body">
                  <div style="font-size: 8px; color: #334155; line-height: 1.3; overflow-wrap: anywhere; unicode-bidi: plaintext;">${h(data.recipient.instructions)}</div>
                </div>
              </div>
            ` : ''}

            <!-- ═══ COD (3-column table); a prepaid order has no COD cell (D-159) ═══ -->
            <div style="border: 1.5px solid #14532d; border-radius: 4px; overflow: hidden; flex: 0 0 auto;">
              <div style="display: flex;">
                ${prepaid ? '' : `
                <div style="flex: 2; display: flex; flex-direction: column; border-left: 1px solid #14532d;">
                  <div style="background: #14532d; color: #ffffff; padding: 1.1mm; font-size: 8.5px; font-weight: 700; display: flex; align-items: center; justify-content: center; gap: 1mm;">${svg.layers}<span>التحصيل عند الاستلام (COD)</span></div>
                  <div data-cod style="flex: 1; background: #f0fdf4; padding: 1.1mm; text-align: center; white-space: nowrap;">
                    <span style="font-size: 15px; font-weight: 900; color: #14532d;">${(data.financials.codAmount ?? 0).toLocaleString('en-US')}</span>
                    <span style="font-size: 10px; font-weight: 700; color: #166534; margin-right: 1mm;">${h(data.financials.currency)}</span>
                  </div>
                </div>`}
                ${data.financials.recipientShippingFee?.show ? `
                <div style="flex: 1; display: flex; flex-direction: column; border-left: 1px solid #14532d;">
                  <div style="background: #14532d; color: #ffffff; padding: 1.1mm; font-size: 8.5px; font-weight: 700; display: flex; align-items: center; justify-content: center; gap: 1mm;">${svg.truckSm}<span>أجور الشحن على المستلم</span></div>
                  <div style="flex: 1; background: #f0fdf4; padding: 1.1mm; text-align: center;">
                    <div style="font-size: 11px; font-weight: 900; color: #14532d;">${h(waybillRecipientFeeText(data.financials.recipientShippingFee))}</div>
                  </div>
                </div>` : ''}
                <div style="flex: 1; display: flex; flex-direction: column;">
                  <div style="background: #14532d; color: #ffffff; padding: 1.1mm; font-size: 8.5px; font-weight: 700; display: flex; align-items: center; justify-content: center; gap: 1mm;">${svg.card}<span>طريقة الدفع</span></div>
                  <div style="flex: 1; background: #f0fdf4; padding: 1.1mm; text-align: center;">
                    <div style="font-size: ${prepaid ? 15 : 11}px; font-weight: 900; color: #14532d;">${prepaid ? 'مدفوع مسبقاً' : h(data.financials.paymentMethod)}</div>
                  </div>
                </div>
              </div>
            </div>

            <!-- ═══ ITEMS TABLE ═══ -->
            <div class="items">
              <div class="items-head" style="display: flex; justify-content: space-between; align-items: center; font-size: 10px; font-weight: 800; color: #14532d; margin-bottom: 0.6mm;">
                <span style="display: flex; align-items: center; gap: 1mm;">${svg.box}<span>محتويات الشحنة</span></span>
                <span>إجمالي القطع : ${data.totalQuantity}</span>
              </div>
              <table class="items-table">
                <thead>
                  <tr>
                    <th style="width: 24px; text-align: center; color: #ffffff;">#</th>
                    <th style="color: #ffffff;">المنتج</th>
                    <th style="width: 65px; color: #ffffff;">الرمز (SKU)</th>
                    <th style="width: 40px; text-align: center; color: #ffffff;">الكمية</th>
                  </tr>
                </thead>
                <tbody>
                  ${items.map((item: any, idx: number) => `
                    <tr class="item-row" style="background: ${idx % 2 === 0 ? '#ffffff' : '#f0fdf4'};">
                      <td style="text-align: center; font-family: monospace;">${idx + 1}</td>
                      <td><strong>${h(item.name)}</strong></td>
                      <td style="font-family: monospace; color: #475569; font-size: 9px;">${h(item.sku)}</td>
                      <td style="text-align: center; font-weight: 800;">${item.quantity}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>

            <!-- ═══ FOOTER ═══ -->
            <div class="footer-row">
              <div style="display: flex; align-items: center; gap: 3px;">${svg.file}<span>توقيع المستلم: ____________________</span></div>
              <div style="display: flex; align-items: center; gap: 3px;">${svg.calendar}<span>تاريخ الاستلام: ____ / ____ / 202_</span></div>
            </div>

          </div>
    `;
    return { body, singleSku };
  }

  /**
   * Loads the waybill data of many orders in ONE query (plus the origin address once), in the
   * requested order. Orders that do not exist or belong to another company are left out, exactly
   * as before. The data is built by the same code as the single label.
   */
  private async loadWaybillDataBatch(orderIds: string[], user: AuthPrincipal): Promise<OmsWaybillData[]> {
    if (orderIds.length === 0) return [];
    const orders = await this.prisma.omsOrder.findMany({
      where: {
        id: { in: orderIds },
        ...(user.companyId ? { companyId: user.companyId } : {}),
      },
      include: {
        company: true,
        lines: { include: { product: true } },
        outboundOrder: {
          include: {
            carrierShipments: {
              where: ACTIVE_CARRIER_SHIPMENT_WHERE,
              orderBy: { createdAt: 'desc' },
              take: 1,
              include: { provider: true },
            },
          },
        },
      },
    });
    const origin = await this.prisma.shippingOriginAddress.findUnique({ where: { id: 'default' } });
    const byId = new Map<string, any>((orders as any[]).map((order) => [order.id, order]));
    const result: OmsWaybillData[] = [];
    for (const id of orderIds) {
      const order = byId.get(id);
      if (!order) continue;
      const shipment = order.outboundOrderId ? (order.outboundOrder?.carrierShipments?.[0] ?? null) : null;
      result.push(this.buildWaybillData(order, shipment, origin));
    }
    return result;
  }

  /**
   * Client 2026-12-16: which of these orders can print a waybill now, without making a PDF. A
   * carrier waybill waits for the carrier's tracking number (Sila sends it a minute or two after the
   * shipment), and the app checks again every few seconds. Same company scope, same active shipment
   * and same rule (`waybillEligibility`) as the PDF, so the two never disagree; in the order asked,
   * each order once, at most as many as one PDF holds.
   */
  async waybillReadiness(
    orderIds: string[],
    user: AuthPrincipal,
  ): Promise<Array<{ orderId: string; orderNumber: string; printable: boolean; reason: WaybillSkipReason | null }>> {
    const unique = [...new Set(orderIds.map((id) => id.trim()).filter(Boolean))].slice(
      0,
      OmsWaybillService.MAX_LABEL_ORDERS,
    );
    if (unique.length === 0) return [];
    const orders = (await this.prisma.omsOrder.findMany({
      where: {
        id: { in: unique },
        ...(user.companyId ? { companyId: user.companyId } : {}),
      },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        shippingMethod: true,
        outboundOrderId: true,
        outboundOrder: {
          select: {
            status: true,
            shippingMethod: true,
            carrierShipments: {
              where: ACTIVE_CARRIER_SHIPMENT_WHERE,
              orderBy: { createdAt: 'desc' },
              take: 1,
              include: { provider: true },
            },
          },
        },
      },
    })) as any[];
    const byId = new Map<string, any>(orders.map((order) => [order.id, order]));
    const result: Array<{ orderId: string; orderNumber: string; printable: boolean; reason: WaybillSkipReason | null }> = [];
    for (const id of unique) {
      const order = byId.get(id);
      if (!order) continue;
      // The same active shipment the PDF loader picks (loadWaybillDataBatch).
      const shipment = order.outboundOrderId ? (order.outboundOrder?.carrierShipments?.[0] ?? null) : null;
      const waybill = waybillEligibility({
        status: order.status,
        outboundStatus: order.outboundOrder?.status,
        shippingMethod: order.shippingMethod,
        outboundShippingMethod: order.outboundOrder?.shippingMethod,
        activeShipment: shipment,
      });
      result.push({ orderId: order.id, orderNumber: order.orderNumber, printable: waybill.printable, reason: waybill.reason });
    }
    return result;
  }

  /** A Babel/Sena order is one label per part; every other order is one label. */
  private labelDataPages(data: OmsWaybillData): OmsWaybillData[] {
    if (!data.partBarcodes || data.partBarcodes.length === 0) return [data];
    return data.partBarcodes.map((barcode, i) => ({
      ...data,
      partIndex: i + 1,
      partTotal: data.partBarcodes!.length,
      partBarcode: barcode,
      mainAwb: data.mainAwb || data.carrierTrackingNumber,
    }));
  }

  /** Renders label pages as one document per chunk (one Chromium print each), joined in order. */
  private async renderLabelPages(pages: OmsWaybillData[]): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for (let start = 0; start < pages.length; start += OmsWaybillService.LABEL_CHUNK_SIZE) {
      const labels: Array<{ body: string; singleSku: boolean }> = [];
      for (const page of pages.slice(start, start + OmsWaybillService.LABEL_CHUNK_SIZE)) {
        labels.push(await this.labelBody(page, true));
      }
      chunks.push(
        await this.pdfService.renderHtml(this.combinedLabelsHtml(labels), {
          width: '100mm',
          height: '150mm',
          margin: { top: '0', bottom: '0', left: '0', right: '0' },
          preferCSSPageSize: true,
        }),
      );
    }
    if (chunks.length === 1) return chunks[0];
    const merged = await PDFDocument.create();
    for (const chunk of chunks) {
      const source = await PDFDocument.load(chunk);
      for (const page of await merged.copyPages(source, source.getPageIndices())) merged.addPage(page);
    }
    return Buffer.from(await merged.save());
  }

  /** At most this many orders go into one label PDF. */
  static readonly MAX_LABEL_ORDERS = 500;
  /** Label pages printed per Chromium call. */
  static readonly LABEL_CHUNK_SIZE = 200;

  /**
   * One PDF, one label page per printable order, in the order that was requested (M2-07).
   * Orders outside the user's company are ignored; every other order that is not printed is
   * reported with its reason, so the count shown to the user matches the pages in the file.
   * Page size stays 100×150 mm. At most 500 orders are printed; `requested` says how many
   * different orders were asked for so the app can tell the user when the rest was left out.
   */
  async generateCombinedWaybillPdf(
    orderIds: string[],
    user: AuthPrincipal,
  ): Promise<{
    buffer: Buffer;
    filename: string;
    count: number;
    requested: number;
    limit: number;
    printedOrderNumbers: string[];
    skipped: Array<{ orderId: string; orderNumber: string; reason: WaybillSkipReason }>;
  }> {
    const requestedIds = [...new Set(orderIds.map((id) => id.trim()).filter(Boolean))];
    const unique = requestedIds.slice(0, OmsWaybillService.MAX_LABEL_ORDERS);
    const printedOrderNumbers: string[] = [];
    const skipped: Array<{ orderId: string; orderNumber: string; reason: WaybillSkipReason }> = [];
    const pages: OmsWaybillData[] = [];

    for (const data of await this.loadWaybillDataBatch(unique, user)) {
      if (!data.waybill.printable && data.waybill.reason) {
        skipped.push({ orderId: data.orderId, orderNumber: data.orderNumber, reason: data.waybill.reason });
        continue;
      }
      pages.push(...this.labelDataPages(data));
      printedOrderNumbers.push(data.orderNumber);
    }

    if (printedOrderNumbers.length === 0) {
      const counts = OmsWaybillService.skippedCounts(skipped);
      const reasons = Object.keys(counts) as WaybillSkipReason[];
      const en = reasons.map((reason) => `${counts[reason]} ${WAYBILL_SKIP_TEXT[reason].en}`).join(', ');
      const ar = reasons.map((reason) => `${counts[reason]} ${WAYBILL_SKIP_TEXT[reason].ar}`).join('، ');
      throw new BadRequestException(
        reasons.length
          ? `No shipping labels for the selected orders: ${en}. / لا توجد بوالص للطلبات المحددة: ${ar}.`
          : 'No shipping labels are available for the selected orders. / لا توجد بوالص للطلبات المحددة.',
      );
    }

    return {
      buffer: await this.renderLabelPages(pages),
      filename: `shipping-labels-${printedOrderNumbers.length}.pdf`,
      count: printedOrderNumbers.length,
      requested: requestedIds.length,
      limit: OmsWaybillService.MAX_LABEL_ORDERS,
      printedOrderNumbers,
      skipped,
    };
  }

  static skippedCounts(
    skipped: Array<{ reason: WaybillSkipReason }>,
  ): Partial<Record<WaybillSkipReason, number>> {
    const counts: Partial<Record<WaybillSkipReason, number>> = {};
    for (const { reason } of skipped) counts[reason] = (counts[reason] ?? 0) + 1;
    return counts;
  }

  /** Headers for a labels PDF: how many labels it holds, and why the other orders were skipped. */
  static labelPdfHeaders(
    result: {
      buffer?: Buffer;
      filename?: string;
      count: number;
      requested?: number;
      limit?: number;
      skipped: Array<{ reason: WaybillSkipReason }>;
    },
    setHeader: (name: string, value: string) => void,
  ): void {
    if (result.buffer) {
      setHeader('Content-Type', 'application/pdf');
      setHeader('Content-Length', String(result.buffer.length));
    }
    if (result.filename) setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    setHeader('X-Label-Count', String(result.count));
    setHeader('X-Label-Skipped', JSON.stringify(OmsWaybillService.skippedCounts(result.skipped)));
    // How many different orders were asked for, how many were printed, and the most one PDF holds,
    // so the app can say plainly when a long selection was cut.
    const exposed = ['Content-Disposition', 'X-Label-Count', 'X-Label-Skipped'];
    if (result.requested !== undefined) {
      setHeader('X-Waybills-Requested', String(result.requested));
      setHeader('X-Waybills-Printed', String(result.count));
      setHeader('X-Waybills-Limit', String(result.limit ?? OmsWaybillService.MAX_LABEL_ORDERS));
      exposed.push('X-Waybills-Requested', 'X-Waybills-Printed', 'X-Waybills-Limit');
    }
    setHeader('Access-Control-Expose-Headers', exposed.join(', '));
  }

  async exportWaybillsExcel(orderIds: string[], user: AuthPrincipal): Promise<{
    buffer: Buffer;
    filename: string;
    count: number;
  }> {
    const orders = await this.prisma.omsOrder.findMany({
      where: {
        id: { in: orderIds },
        ...(user.companyId ? { companyId: user.companyId } : {}),
      },
      include: {
        company: true,
        lines: {
          include: {
            product: true,
          },
        },
        outboundOrder: {
          include: {
            carrierShipments: {
              where: ACTIVE_CARRIER_SHIPMENT_WHERE,
              orderBy: { createdAt: 'desc' },
              take: 1,
            },
          },
        },
      },
    });

    const rows = orders.map((order: any) => {
      const shipment = order.outboundOrder?.carrierShipments?.[0] ?? null;
      return {
      'رقم الطلب': order.orderNumber,
      'تاريخ الطلب': order.createdAt.toISOString().split('T')[0],
      'اسم المستلم': order.recipientName || '—',
      'هاتف المستلم': order.recipientPhone || '—',
      'المدينة': order.city || '—',
      'الحي/المنطقة': order.district || '—',
      'العنوان': waybillAddressText(order) || '—',
      'ملاحظات والتسليم': order.deliveryInstructions || order.notes || '—',
      'مبلغ COD': order.paymentMethod === 'PREPAID' ? '—' : Number(order.codAmount ?? 0),
      'العملة': paperCurrency(order.currency) ?? 'USD',
      'طريقة الدفع': order.paymentMethod || 'COD',
      // Owner 2026-12-16: the waybill sheet follows the waybill: a fee only when the buyer pays it.
      'أجور الشحن على المستلم': (() => {
        const fee = waybillRecipientShippingFee(order, shipment);
        return fee.show ? waybillRecipientFeeText(fee) : '—';
      })(),
      'رقم البوليصة الداخلي': order.orderNumber,
      'رقم التتبع لدى الناقل': this.resolveCarrierAwb(shipment) || 'بانتظار رقم الناقل',
      'اسم الناقل':
        resolveShippingCarrierName({
          carrier: order.carrier,
          shippingProviderCode:
            shipment?.providerCode ||
            order.outboundOrder?.shippingProviderCode ||
            order.shippingProviderCode,
          shippingServiceId: order.shippingServiceId,
          outboundOrder: {
            carrier: order.outboundOrder?.carrier,
            shippingProviderCode: order.outboundOrder?.shippingProviderCode,
            shippingServiceId: order.outboundOrder?.shippingServiceId,
            carrierShipments: shipment
              ? [
                  {
                    status: shipment.status,
                    supersededAt: shipment.supersededAt,
                    providerCode: shipment.providerCode,
                    rawResultMeta: shipment.rawResultMeta,
                  },
                ]
              : [],
          },
        }) || 'إمداد اكسبرس',
    };
    });

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'البولايص');

    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    const filename = `waybills-export-${new Date().toISOString().split('T')[0]}.xlsx`;

    return {
      buffer,
      filename,
      count: orders.length,
    };
  }
}

/** What the paper calls a currency: the lira by its full name, never the database code. The rest as they are. */
function paperCurrency(currency: string | null | undefined): string | null {
  return currency === 'SYP_NEW' ? currencyText(currency, 'ar') : currency || null;
}

/**
 * Owner 2026-12-16: the buyer never sees EMDAD's shipping fee (EMDAD's price to the merchant). The waybill
 * shows a shipping fee only when the buyer pays it (shipping payer = receiver), and then it is what the
 * buyer pays the carrier: the carrier's fee in its own currency (manual cost, else the carrier's cost,
 * else its first quote); null when no carrier fee is known yet. On a lira order a fee in another currency is
 * left out too (D-168): the parcel names one currency only.
 */
export function waybillRecipientShippingFee(
  order: { shippingPayer?: string | null; currency?: string | null },
  shipment: {
    manualCostAmount?: unknown;
    manualCostCurrency?: string | null;
    shippingCost?: unknown;
    currency?: string | null;
    quotedAmount?: unknown;
    quotedCurrency?: string | null;
  } | null | undefined,
): { show: boolean; amount: number | null; currency: string | null } {
  if (order.shippingPayer !== 'receiver') return { show: false, amount: null, currency: null };
  const UNKNOWN = { show: true, amount: null, currency: null };
  const pick = (amount: unknown, currency: string | null | undefined) => {
    const n = amount == null ? NaN : Number(amount);
    if (!Number.isFinite(n) || n <= 0) return null;
    if (storedCurrency(order.currency) !== 'SYP_NEW') return { show: true, amount: n, currency: paperCurrency(currency) };
    // A carrier's SYP is the new lira (D-160).
    return parseOrderCurrency(currency) === 'SYP_NEW' ? { show: true, amount: n, currency: paperCurrency('SYP_NEW') } : UNKNOWN;
  };
  return (
    pick(shipment?.manualCostAmount, shipment?.manualCostCurrency) ??
    pick(shipment?.shippingCost, shipment?.currency) ??
    pick(shipment?.quotedAmount, shipment?.quotedCurrency) ??
    UNKNOWN
  );
}

/** The fee cell text: "3.5 USD", "480 ليرة سورية جديدة", or "paid by the recipient" when the amount is not known. */
export function waybillRecipientFeeText(fee: { amount: number | null; currency: string | null }): string {
  if (fee.amount == null) return 'يدفعها المستلم';
  return `${fee.amount.toLocaleString('en-US')}${fee.currency ? ` ${fee.currency}` : ''}`;
}

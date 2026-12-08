import { Injectable, NotFoundException } from '@nestjs/common';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PdfService } from '../../pdf/pdf.service';
import { buildProductLabelData, renderProductLabelHtml } from './product-label.util';
import { ProductsService } from './products.service';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const QRCode = require('qrcode');

@Injectable()
export class ProductLabelService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly products: ProductsService,
    private readonly pdf: PdfService,
  ) {}

  /** One 10 × 15 cm label (same page as the OMS waybill). Company scoping = same as viewing the product. */
  async renderLabel(
    productId: string,
    user: AuthPrincipal,
    lotId?: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const product = await this.products.findById(productId, user);
    let lot: { id: string; lotNumber: string; expiryDate: Date | null } | null = null;
    if (lotId) {
      lot = await this.prisma.lot.findFirst({
        where: { id: lotId, productId: product.id },
        select: { id: true, lotNumber: true, expiryDate: true },
      });
      if (!lot) throw new NotFoundException('Lot not found for this product.');
    }
    const stock = await this.prisma.currentStock.findMany({
      where: {
        productId: product.id,
        quantityOnHand: { gt: 0 },
        ...(lot ? { lotId: lot.id } : {}),
      },
      select: { location: { select: { name: true, fullPath: true } } },
    });
    const data = buildProductLabelData({
      product,
      lot,
      locationNames: stock.map((s) => s.location?.fullPath || s.location?.name || ''),
    });
    const qr: string = await QRCode.toDataURL(data.qrText, {
      margin: 0,
      width: 400,
      errorCorrectionLevel: 'M',
      color: { dark: '#0f172a', light: '#ffffff' },
    });
    const html = renderProductLabelHtml(data, qr, this.pdf.logo);
    const buffer = await this.pdf.renderHtml(html, {
      width: '100mm',
      height: '150mm',
      margin: { top: '0', bottom: '0', left: '0', right: '0' },
      preferCSSPageSize: true,
    });
    const safe = product.sku.replace(/[^A-Za-z0-9._-]+/g, '-') || 'product';
    return { buffer, filename: `product-label-${safe}${lot ? `-${lot.lotNumber.replace(/[^A-Za-z0-9._-]+/g, '-')}` : ''}.pdf` };
  }
}

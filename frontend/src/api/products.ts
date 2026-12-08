import { PageResult, api } from './client';

export type ProductTrackingType = 'none' | 'lot' | 'package';
export type ProductUom = 'piece' | 'kg' | 'litre' | 'carton' | 'pallet' | 'box' | 'roll';

export interface Product {
  id: string;
  companyId: string;
  name: string;
  sku: string;
  barcode: string | null;
  description: string | null;
  trackingType: ProductTrackingType;
  uom: ProductUom;
  expiryTracking: boolean;
  minStockThreshold: number;
  /** Centimetres; API may return string (decimal). */
  lengthCm?: string | number | null;
  widthCm?: string | number | null;
  heightCm?: string | number | null;
  /** Kilograms; API may return string (decimal). */
  weightKg?: string | number | null;
  status: 'active' | 'suspended' | 'archived';
  createdAt: string;
  /** Public media path for product image (list API). */
  imageUrl?: string | null;
  company?: { id: string; name: string; logoUrl?: string | null };
  /** Sum of `quantity_on_hand` across stock rows (from list API). */
  totalOnHand?: string;
  totalReserved?: string;
  /** Server hint: stock is zero and row is not archived (delete may still fail on FKs). */
  deletable?: boolean;
  /** Server hint: stock is zero and row can be archived (hidden from active catalog). */
  archivable?: boolean;
}

export interface CreateProductInput {
  companyId: string;
  name: string;
  sku?: string;
  barcode?: string;
  description?: string;
  uom?: ProductUom;
  /** When true, lots for this product require expiry dates where applicable. */
  expiryTracking?: boolean;
  minStockThreshold?: number;
  lengthCm?: number;
  widthCm?: number;
  heightCm?: number;
  /** FIN-0011: optional; the warehouse measures new products after their first inbound. */
  weightKg?: number;
}

export interface UpdateProductInput {
  expiryTracking?: boolean;
  name?: string;
  sku?: string;
  barcode?: string;
  description?: string;
  uom?: ProductUom;
  minStockThreshold?: number;
  /** FIN-0011: leave out to keep; weight and dimensions can be changed but not removed. */
  lengthCm?: number;
  widthCm?: number;
  heightCm?: number;
  weightKg?: number;
}

export interface ProductListQuery {
  companyId?: string;
  status?: string;
  /** Legacy: matches name OR sku OR barcode. */
  search?: string;
  /** Substring match on product name (maps to `productName` query param). */
  productName?: string;
  sku?: string;
  /** Substring match on barcode (maps to `productBarcode` query param). */
  productBarcode?: string;
  includeArchived?: boolean;
  limit?: number;
  offset?: number;
}

export interface ProductLot {
  id: string;
  lotNumber: string;
  expiryDate: string | null;
}

export const ProductsApi = {
  async get(id: string): Promise<Product> {
    const { data } = await api.get<Product>(`/products/${id}`);
    return data;
  },

  /** Product identification label (PDF, 10 x 15 cm). `lotId` prints a lot label. Saves the file. */
  async downloadLabel(productId: string, lotId?: string): Promise<void> {
    const response = await api.get<Blob>(`/products/${encodeURIComponent(productId)}/label`, {
      params: lotId ? { lotId } : undefined,
      responseType: 'blob',
    });
    const disposition = response.headers['content-disposition'] as string | undefined;
    const filename = disposition?.match(/filename="([^"]+)"/)?.[1] ?? 'product-label.pdf';
    const url = URL.createObjectURL(response.data);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  },

  async listLots(productId: string): Promise<ProductLot[]> {
    const { data } = await api.get<ProductLot[]>(`/products/${productId}/lots`);
    return data;
  },

  async list(query: ProductListQuery = {}): Promise<PageResult<Product>> {
    const params: Record<string, string | number | boolean> = {
      limit: query.limit ?? 200,
    };
    if (query.offset != null) params.offset = query.offset;
    const companyId = query.companyId?.trim();
    if (companyId) params.companyId = companyId;
    const status = query.status?.trim();
    if (status && status !== 'all') params.status = status;
    const search = query.search?.trim();
    if (search) params.search = search;
    const productName = query.productName?.trim();
    if (productName) params.productName = productName;
    const sku = query.sku?.trim();
    if (sku) params.sku = sku;
    const productBarcode = query.productBarcode?.trim();
    if (productBarcode) params.productBarcode = productBarcode;
    if (query.includeArchived === true) params.includeArchived = true;
    const { data } = await api.get<PageResult<Product>>('/products', { params });
    return data;
  },
  async create(input: CreateProductInput): Promise<Product> {
    const { data } = await api.post<Product>('/products', input, {
      headers: { 'X-Company-Id': input.companyId },
    });
    return data;
  },
  async update(id: string, input: UpdateProductInput): Promise<Product> {
    const { data } = await api.patch<Product>(`/products/${id}`, input);
    return data;
  },
  async archive(id: string): Promise<Product> {
    const { data } = await api.delete<Product>(`/products/${id}`);
    return data;
  },

  async suspend(id: string): Promise<Product> {
    const { data } = await api.post<Product>(`/products/${id}/suspend`);
    return data;
  },

  async unsuspend(id: string): Promise<Product> {
    const { data } = await api.post<Product>(`/products/${id}/unsuspend`);
    return data;
  },

  /** Permanent delete when server checks pass (no stock, no order/history refs). */
  async hardDelete(id: string): Promise<{ id: string; deleted: true }> {
    const { data } = await api.delete<{ id: string; deleted: true }>(`/products/${id}/hard`);
    return data;
  },
  async nextSku(companyId: string): Promise<{ sku: string }> {
    const { data } = await api.get<{ sku: string }>('/products/next-sku', {
      params: { companyId },
    });
    return data;
  },
  async exportExcel(query: ProductListQuery = {}): Promise<Blob> {
    return ProductsApi.export(query, 'xlsx');
  },

  async export(
    query: ProductListQuery = {},
    format: 'xlsx' | 'csv' = 'xlsx',
  ): Promise<Blob> {
    const params: Record<string, string | number | boolean> = { format };
    const companyId = query.companyId?.trim();
    if (companyId) params.companyId = companyId;
    const status = query.status?.trim();
    if (status && status !== 'all') params.status = status;
    const search = query.search?.trim();
    if (search) params.search = search;
    const productName = query.productName?.trim();
    if (productName) params.productName = productName;
    const sku = query.sku?.trim();
    if (sku) params.sku = sku;
    const productBarcode = query.productBarcode?.trim();
    if (productBarcode) params.productBarcode = productBarcode;
    if (query.includeArchived === true) params.includeArchived = true;

    const res = await api.get('/products/export', {
      params,
      responseType: 'blob',
    });
    return res.data;
  },
};


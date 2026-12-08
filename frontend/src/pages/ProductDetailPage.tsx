import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';

import { Alert, Icon, Page, PageHead } from '@ds5';

import { ProductsApi } from '../api/products';
import { ProductDetailsCard } from '../components/products/ProductDetailsCard';
import { QK } from '../constants/query-keys';
import { useWmsTranslation } from '../lib/ui-i18n';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function ProductDetailPage() {
  const { sku = '' } = useParams<{ sku: string }>();
  const { t } = useWmsTranslation();
  const decoded = decodeURIComponent(sku);
  const loadById = UUID_RE.test(decoded);

  const productQuery = useQuery({
    queryKey: [...QK.products, loadById ? 'by-id' : 'by-sku', decoded],
    queryFn: async () => {
      if (loadById) {
        return ProductsApi.get(decoded);
      }
      const list = await ProductsApi.list({ sku: decoded, limit: 50 });
      const exact = list.items.filter((p) => p.sku.toLowerCase() === decoded.toLowerCase());
      if (exact.length === 1) return exact[0]!;
      if (exact.length > 1) {
        return exact.sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
        )[0]!;
      }
      return null;
    },
    enabled: !!decoded,
  });

  const product = productQuery.data;

  return (
    <Page>
      <PageHead
        title={product?.name ?? t(['Product details', 'تفاصيل المنتج'])}
        subtitle={
          product?.sku
            ? `${product.sku}${product.company?.name ? ` · ${product.company.name}` : ''}`
            : t(['Warehouse product catalog', 'كتالوج منتجات المستودع'])
        }
        actions={
          <Link to="/products" className="ed-btn ed-btn-ghost">
            <Icon name="chevron-left" />
            {t(['Back to products', 'العودة إلى المنتجات'])}
          </Link>
        }
      />

      {productQuery.isError ? (
        <Alert tone="danger" title={t(['Could not load product details.', 'تعذّر تحميل تفاصيل المنتج.'])} />
      ) : null}

      {productQuery.isPending ? (
        <div className="ed-card ed-card-body" aria-busy="true">
          <div className="ed-stack">
            <span className="ed-skel" style={{ width: '40%' }} />
            <span className="ed-skel" style={{ width: '70%' }} />
            <span className="ed-skel" style={{ width: '55%' }} />
          </div>
        </div>
      ) : null}

      {!productQuery.isPending && !productQuery.isError && !product ? (
        <Alert tone="danger" title={t(['Product not found for this SKU.', 'لم يُعثر على منتج بهذا SKU.'])} />
      ) : null}

      {product ? <ProductDetailsCard product={product} /> : null}
    </Page>
  );
}

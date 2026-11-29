# Warehouse filter on the Inventory page

| | |
|---|---|
| Owner | Member 2 |
| Priority (from the PDF) | 1 |
| PDF source | Row 4 |
| Why this owner | A filter on one page; the API already accepts the parameter. |

## Client's wording (Arabic)

> فلتر المستودعات في المخزون: إضافة فلتر لعرض رصيد مستودع حلب على حدة، ومخزون مستودع دمشق على حدة، والإبقاء على خيار الكل لعرض إجمالي المخزون الكلي.

## Requirement

A warehouse filter: Aleppo alone, Damascus alone, or All (total stock).

## What the code does today

- `frontend/src/pages/InventoryPage.tsx` forces one default warehouse (`useDefaultWarehouseId`, about line 120) and disables the query and exports without it.
- `warehouseId` is optional in `backend/src/modules/inventory/dto/stock-query.dto.ts`; `backend/src/modules/inventory/stock-by-product.query.ts` filters only when it is given.

## What to do

- Add a dropdown built from the warehouses list (do not hard-code names or ids), with "All".
- Send no `warehouseId` for All; apply the choice to table and exports.
- Check that All sums each product into one row and that exports work without a warehouse.

## Files

- `frontend/src/pages/InventoryPage.tsx`, `frontend/src/api/inventory.ts`, and `backend/src/modules/inventory/` if All needs it

## Done when

- Per-warehouse figures add up to the All figure; export matches the screen.

## Merge order and conflicts

- Do not change `frontend/src/hooks/useDefaultWarehouse.ts`; about 25 files use it.

import { EmptyState, Skeleton, TableCardHeader } from '@ds';
import type { ReactNode } from 'react';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { tr } from '../lib/ui-text';

export interface Column<T> {
  header: ReactNode;
  accessor: (row: T) => ReactNode;
  className?: string;
  width?: string;
}

interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  /** Page title rendered inside the card, above column headers. */
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  titleAs?: 'h1' | 'h2' | 'h3';
  empty?: ReactNode;
  loading?: boolean;
  onRowClick?: (row: T) => void;
  getRowClassName?: (row: T) => string | undefined;
  /** When set, a header row is shown each time the group changes. Pass rows already ordered by group. */
  /** Group label of a row; an array is nested levels, outermost first (owner 2026-12-07). */
  groupBy?: (row: T) => string | string[];
  /** When set, rows are treated as the current server page (no client slice). */
  serverPagination?: {
    total: number;
    page: number;
    pageSize: number;
    onPageChange: (page: number) => void;
    onPageSizeChange: (pageSize: number) => void;
    pageSizeOptions?: number[];
  };
  labels?: {
    rowsSuffix?: string;
    resultsSuffix?: string;
    ofWord?: string;
    previous?: string;
    next?: string;
    rowsPerPageAria?: string;
  };
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  title,
  description,
  actions,
  titleAs,
  empty,
  loading,
  onRowClick,
  getRowClassName,
  groupBy,
  serverPagination,
  labels,
}: DataTableProps<T>) {
  const [rowsPerPage, setRowsPerPage] = useState(20);
  const [page, setPage] = useState(1);
  const isRtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';

  const isServer = !!serverPagination;
  const effectivePageSize = isServer ? serverPagination.pageSize : rowsPerPage;
  const effectivePage = isServer ? serverPagination.page : page;
  const totalRows = isServer ? serverPagination.total : rows.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / effectivePageSize));
  const pageSizeOptions = serverPagination?.pageSizeOptions ?? [10, 20, 50, 100];

  useEffect(() => {
    if (!isServer && page > totalPages) setPage(totalPages);
  }, [page, totalPages, isServer]);

  const pagedRows = useMemo(() => {
    if (isServer) return rows;
    const start = (page - 1) * rowsPerPage;
    return rows.slice(start, start + rowsPerPage);
  }, [isServer, page, rows, rowsPerPage]);

  const startDisplay = totalRows === 0 ? 0 : (effectivePage - 1) * effectivePageSize + 1;
  const endDisplay = totalRows === 0 ? 0 : Math.min(effectivePage * effectivePageSize, totalRows);

  return (
    <div className="ed-table-wrap ed-table-legacy-wrap">
      <TableCardHeader title={title} description={description} actions={actions} titleAs={titleAs} />
      <div className="ed-table-scroll">
        <table className="ed-table ed-table-legacy">
          <thead>
            <tr>
              {columns.map((c, colIdx) => (
                <th
                  key={colIdx}
                  scope="col"
                  className={`${isRtl ? 'text-right' : 'text-left'} ${c.className ?? ''}`}
                  style={c.width ? { width: c.width } : undefined}
                >
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              Array.from({ length: 6 }).map((_, rowIdx) => (
                <tr key={`skeleton-${rowIdx}`}>
                  {columns.map((c, colIdx) => (
                    <td key={colIdx} className={c.className ?? ''}>
                      <Skeleton height={14} width={colIdx === 0 ? '70%' : '55%'} />
                    </td>
                  ))}
                </tr>
              ))
            ) : pagedRows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-6">
                  {typeof empty === 'string' || empty == null ? (
                    <EmptyState size="sm" title={empty ?? tr('No data.', 'لا توجد بيانات.')} />
                  ) : (
                    empty
                  )}
                </td>
              </tr>
            ) : (
              pagedRows.map((row, rowIdx) => {
                const levels = groupBy ? groupLevelsOf(groupBy(row)) : [];
                const prev = groupBy && rowIdx > 0 ? groupLevelsOf(groupBy(pagedRows[rowIdx - 1])) : null;
                // A header for each level whose path (this level and the ones above it) starts here.
                const firstNew = prev == null ? 0 : levels.findIndex((_, l) => levels.slice(0, l + 1).join('\u001f') !== prev.slice(0, l + 1).join('\u001f'));
                const headers = groupBy && firstNew >= 0 ? levels.slice(firstNew).map((_label, i) => firstNew + i) : [];
                return (
                  <Fragment key={rowKey(row)}>
                {headers.map((l) => {
                  const path = levels.slice(0, l + 1).join('\u001f');
                  const count = pagedRows.filter((r) => groupLevelsOf(groupBy!(r)).slice(0, l + 1).join('\u001f') === path).length;
                  return (
                    <tr key={`g-${l}`} className={l === 0 ? 'bg-surface-sunken' : 'bg-surface-card-muted'} data-testid={`table-group-${l}`}>
                      <td
                        colSpan={columns.length}
                        className="py-1.5 pe-3 text-xs font-semibold text-text-strong"
                        style={{ paddingInlineStart: `${12 + l * 20}px` }}
                      >
                        {levels[l] || '—'} <span className="font-normal text-text-muted">({count})</span>
                      </td>
                    </tr>
                  );
                })}
                <tr
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={[
                    onRowClick ? 'cursor-pointer' : null,
                    getRowClassName?.(row),
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  {columns.map((c, colIdx) => (
                    <td key={colIdx} className={c.className ?? ''}>
                      {c.accessor(row)}
                    </td>
                  ))}
                </tr>
                  </Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      <div className="ed-table-foot">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={labels?.rowsPerPageAria ?? tr('Rows per page', 'عدد الصفوف')}
            className="ed-select ed-select-sm ed-select-auto"
            value={effectivePageSize}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (isServer) {
                serverPagination!.onPageSizeChange(n);
              } else {
                setRowsPerPage(n);
                setPage(1);
              }
            }}
          >
            {pageSizeOptions.map((n) => (
              <option key={n} value={n}>
                {n} {labels?.rowsSuffix ?? tr('rows', 'صف')}
              </option>
            ))}
          </select>
          <span className="ed-num">
            {startDisplay}-{endDisplay} {labels?.ofWord ?? tr('of', 'من')} {totalRows} {labels?.resultsSuffix ?? tr('results', 'نتيجة')}
          </span>
        </div>

        <div className="ed-pager">
          <button
            type="button"
            className="ed-btn ed-btn-sm"
            onClick={() => {
              if (isServer) serverPagination!.onPageChange(Math.max(1, effectivePage - 1));
              else setPage((p) => Math.max(1, p - 1));
            }}
            disabled={effectivePage <= 1 || loading || totalRows === 0}
          >
            {labels?.previous ?? tr('Previous', 'السابق')}
          </button>
          <button
            type="button"
            className="ed-btn ed-btn-sm"
            onClick={() => {
              if (isServer) serverPagination!.onPageChange(Math.min(totalPages, effectivePage + 1));
              else setPage((p) => Math.min(totalPages, p + 1));
            }}
            disabled={effectivePage >= totalPages || loading || totalRows === 0}
          >
            {labels?.next ?? tr('Next', 'التالي')}
          </button>
        </div>
      </div>
    </div>
  );
}

function groupLevelsOf(value: string | string[]): string[] {
  return Array.isArray(value) ? value : [value];
}

import { EmptyState, Skeleton, TableCardHeader } from '@ds';
import type { ReactNode } from 'react';
import { Fragment, useEffect, useMemo, useState } from 'react';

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
    <div className="overflow-visible rounded-xl border border-border bg-surface-panel shadow-soft">
      <TableCardHeader title={title} description={description} actions={actions} titleAs={titleAs} />
      <div className="w-full overflow-x-auto overflow-y-visible">
        <table className="min-w-full border-collapse text-sm">
          <thead>
            <tr>
              {columns.map((c, colIdx) => (
                <th
                  key={colIdx}
                  scope="col"
                  className={`whitespace-nowrap bg-surface-card-muted px-3 py-2.5 text-xs font-semibold uppercase tracking-wide text-text-muted ${isRtl ? 'text-right' : 'text-left'} ${c.className ?? ''}`}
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
                <tr key={`skeleton-${rowIdx}`} className="border-t border-border-subtle">
                  {columns.map((c, colIdx) => (
                    <td key={colIdx} className={`px-3 py-3 align-middle ${c.className ?? ''}`}>
                      <Skeleton height={14} width={colIdx === 0 ? '70%' : '55%'} />
                    </td>
                  ))}
                </tr>
              ))
            ) : pagedRows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-6">
                  {typeof empty === 'string' || empty == null ? (
                    <EmptyState size="sm" title={empty ?? 'No data.'} />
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
                    onRowClick
                      ? 'cursor-pointer border-t border-border-subtle transition hover:bg-surface-hover'
                      : 'border-t border-border-subtle transition hover:bg-surface-hover',
                    getRowClassName?.(row),
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  {columns.map((c, colIdx) => (
                    <td key={colIdx} className={`px-3 py-3 align-middle text-sm text-text-body ${c.className ?? ''}`}>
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
      <div className="relative z-0 flex flex-col gap-2 border-t border-border-subtle bg-surface-panel px-4 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm text-text-body">
          <select
            aria-label={labels?.rowsPerPageAria ?? 'Rows per page'}
            className="rounded-lg border border-border bg-surface-panel px-2.5 py-1.5 text-sm text-text-body outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20"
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
                {n} {labels?.rowsSuffix ?? 'rows'}
              </option>
            ))}
          </select>
          <span className="text-xs text-text-muted">
            {startDisplay}-{endDisplay} {labels?.ofWord ?? 'of'} {totalRows} {labels?.resultsSuffix ?? 'results'}
          </span>
        </div>

        <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
          <button
            type="button"
            className="flex-1 rounded-lg border border-border bg-surface-panel px-3 py-1.5 text-sm font-medium text-text-body transition hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-40 sm:flex-none"
            onClick={() => {
              if (isServer) serverPagination!.onPageChange(Math.max(1, effectivePage - 1));
              else setPage((p) => Math.max(1, p - 1));
            }}
            disabled={effectivePage <= 1 || loading || totalRows === 0}
          >
            {labels?.previous ?? 'Previous'}
          </button>
          <button
            type="button"
            className="flex-1 rounded-lg border border-border bg-surface-panel px-3 py-1.5 text-sm font-medium text-text-body transition hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-40 sm:flex-none"
            onClick={() => {
              if (isServer) serverPagination!.onPageChange(Math.min(totalPages, effectivePage + 1));
              else setPage((p) => Math.min(totalPages, p + 1));
            }}
            disabled={effectivePage >= totalPages || loading || totalRows === 0}
          >
            {labels?.next ?? 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}

function groupLevelsOf(value: string | string[]): string[] {
  return Array.isArray(value) ? value : [value];
}

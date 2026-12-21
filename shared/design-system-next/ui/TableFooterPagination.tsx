/**
 * TableFooterPagination — 1-based page footer for chunked server lists. Same look as the ds5 DataTable footer (D-155).
 */

import { IconButton } from '../../ds5/components';
import { cn } from './cn';

export interface ServerPaginationLike {
  total: number;
  /** 1-based page index. */
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
}

export interface TableFooterPaginationProps {
  pagination: ServerPaginationLike;
  isArabic?: boolean;
  className?: string;
}

export function TableFooterPagination({
  pagination,
  isArabic = typeof document !== 'undefined' && document.documentElement.dir === 'rtl',
  className,
}: TableFooterPaginationProps) {
  const { total, page, pageSize, onPageChange } = pagination;
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);
  const canPrev = page > 1;
  const canNext = page * pageSize < total;

  return (
    <div className={cn('ed-table-foot', className)}>
      <div className="ed-pager">
        <span className="ed-num">
          {start}–{end} {isArabic ? 'من' : 'of'} {total}
        </span>
        <IconButton
          icon="chevron-left"
          label={isArabic ? 'السابق' : 'Previous'}
          size="sm"
          outline
          disabled={!canPrev}
          onClick={() => onPageChange(page - 1)}
        />
        <IconButton
          icon="chevron-right"
          label={isArabic ? 'التالي' : 'Next'}
          size="sm"
          outline
          disabled={!canNext}
          onClick={() => onPageChange(page + 1)}
        />
      </div>
    </div>
  );
}

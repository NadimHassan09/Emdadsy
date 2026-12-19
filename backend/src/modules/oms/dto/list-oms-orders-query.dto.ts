import { OmsOrderStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

import { PaginationDto } from '../../../common/dto/pagination.dto';
import { EmptyToUndefined, QueryBoolOptional } from '../../../common/transformers/query-transform';
import { IsUuidLoose } from '../../../common/validators/is-uuid-loose';
import { OMS_GROUP_KEYS } from '../oms-group-by';
import { OMS_OPERATIONAL_STAGE_VALUES } from '../oms-operational-stage';
import { OMS_ORDER_DATE_MODES, type OmsOrderDateMode } from '../oms-order-status-filter.util';

const ORDER_STATUSES = Object.values(OmsOrderStatus);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TOTAL_OPS = ['eq', 'gt', 'gte', 'lt', 'lte'] as const;

export class ListOmsOrdersQueryDto extends PaginationDto {
  @EmptyToUndefined()
  @IsOptional()
  @IsUuidLoose()
  companyId?: string;

  /** Quick/general search across order #, customer, phone, references. */
  @EmptyToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  orderSearch?: string;

  /** Dedicated order identifier / reference filter (advanced). */
  @EmptyToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  orderId?: string;

  /** Dedicated customer (recipient) name filter (advanced). */
  @EmptyToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  customer?: string;

  /** Dedicated recipient phone filter (advanced). */
  @EmptyToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string;

  /** Dedicated city filter (advanced). */
  @EmptyToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  city?: string;

  /** Dedicated shipping carrier filter (advanced). */
  @EmptyToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  carrier?: string;

  /** Who pays shipping: sender, receiver, or reseller. */
  @EmptyToUndefined()
  @IsOptional()
  @IsIn(['sender', 'receiver', 'reseller'])
  shippingPayer?: 'sender' | 'receiver' | 'reseller';

  /** Range filter start order number (e.g. OMS-2026-03700). */
  @EmptyToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  startOrderNo?: string;

  /** Range filter end order number (e.g. OMS-2026-03800). */
  @EmptyToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  endOrderNo?: string;

  /**
   * Numeric total operator used with `totalValue`.
   * Compared against stored `subtotal` (the products total maintained on write, D-147).
   */
  @EmptyToUndefined()
  @IsOptional()
  @IsIn(TOTAL_OPS)
  totalOp?: (typeof TOTAL_OPS)[number];

  @EmptyToUndefined()
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,4})?$/, {
    message: 'totalValue must be a non-negative number',
  })
  @MaxLength(20)
  totalValue?: string;

  @EmptyToUndefined()
  @IsOptional()
  @Matches(DAY, { message: 'createdFrom must be YYYY-MM-DD' })
  createdFrom?: string;

  @EmptyToUndefined()
  @IsOptional()
  @Matches(DAY, { message: 'createdTo must be YYYY-MM-DD' })
  createdTo?: string;

  @EmptyToUndefined()
  @IsOptional()
  @IsIn(OMS_ORDER_DATE_MODES, { message: 'dateMode must be created or closed' })
  dateMode?: OmsOrderDateMode;

  @EmptyToUndefined()
  @IsOptional()
  @IsIn(ORDER_STATUSES)
  status?: OmsOrderStatus;

  /**
   * Warehouse stage inside commercial Processing.
   * Ignored by callers that also send a non-processing status.
   */
  @EmptyToUndefined()
  @IsOptional()
  @IsIn(OMS_OPERATIONAL_STAGE_VALUES)
  operationalStage?: (typeof OMS_OPERATIONAL_STAGE_VALUES)[number];

  @EmptyToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  storeChannel?: string;

  /**
   * M1-01 (D-127): only Out for delivery orders with at least one failed-attempt movement entry
   * (the "With a failed attempt" sub-filter). Derived from the movement log, not a status.
   */
  @QueryBoolOptional()
  @IsOptional()
  @IsBoolean()
  failedAttempt?: boolean;

  /** Owner 2026-12-13: only orders waiting at approval for the warehouse to measure their products. */
  @QueryBoolOptional()
  @IsOptional()
  @IsBoolean()
  needsMeasuring?: boolean;

  /** Owner 2026-12-19: only the orders of this batch (a batch is a label; its orders can be at any status). */
  @EmptyToUndefined()
  @IsOptional()
  @IsUuidLoose()
  batchId?: string;

  /** When "linked" or "unlinked", filter by warehouse link state. */
  @EmptyToUndefined()
  @IsOptional()
  @IsIn(['linked', 'unlinked'])
  linkStatus?: 'linked' | 'unlinked';

  /**
   * Owner 2026-12-07: nested group-by levels, outermost first ("client,city" in a URL, an array in a
   * body). The list and the export are sorted by these levels.
   */
  @IsOptional()
  @Transform(({ value }) =>
    value == null || value === '' ? undefined : Array.isArray(value) ? value : String(value).split(','),
  )
  @IsArray()
  @ArrayMaxSize(OMS_GROUP_KEYS.length)
  @IsIn([...OMS_GROUP_KEYS], { each: true })
  groupBy?: string[];
}

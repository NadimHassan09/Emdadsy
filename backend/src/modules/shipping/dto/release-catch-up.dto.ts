import { ArrayMaxSize, ArrayMinSize, IsArray, IsISO8601, IsUUID } from 'class-validator';

/** Post-release carrier catch-up: apply the polled carrier status to these orders (super_admin). */
export class ApplyReleaseCatchUpDto {
  /** When the release window started (the same time the report was read for). */
  @IsISO8601()
  since!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  orderIds!: string[];
}

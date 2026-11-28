import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsOptional, IsString, MaxLength } from 'class-validator';

/** POST /oms/returns/express/validate — order ids / order numbers / client references. */
export class ExpressReturnValidateDto {
  @IsArray({ message: 'omsOrderIds must be a list.' })
  @ArrayNotEmpty({ message: 'Provide at least one order.' })
  @ArrayMaxSize(500, { message: 'At most 500 orders per request.' })
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  omsOrderIds!: string[];
}

/** POST /oms/returns/express */
export class ExpressReturnDto extends ExpressReturnValidateDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

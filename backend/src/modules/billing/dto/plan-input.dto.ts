import { Type } from 'class-transformer';
import { IsDefined, IsInt, IsNumber, IsOptional, Max, Min, ValidateNested } from 'class-validator';

/** FIN-0062: one fulfillment rule (inbound, outbound or OMS). Full checks: `validatePlanInput`. */
export class PlanFeeRuleDto {
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  baseWeightKg!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  baseUnits!: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  basePrice!: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  weightStepKg!: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  weightStepPrice!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  unitStep!: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  unitStepPrice!: number;
}

export class PlanRulesDto {
  @IsDefined()
  @ValidateNested()
  @Type(() => PlanFeeRuleDto)
  inbound!: PlanFeeRuleDto;

  @IsDefined()
  @ValidateNested()
  @Type(() => PlanFeeRuleDto)
  outbound!: PlanFeeRuleDto;

  @IsDefined()
  @ValidateNested()
  @Type(() => PlanFeeRuleDto)
  oms!: PlanFeeRuleDto;
}

/** FIN-0061 / FIN-0062: the plan sent with a new company (and by the redesigned plan form). */
export class PlanInputDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(366)
  cycleLengthDays!: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  fixedSubscriptionFee!: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  codFeePercent!: number;

  @IsDefined()
  @ValidateNested()
  @Type(() => PlanRulesDto)
  rules!: PlanRulesDto;

  @IsOptional()
  autoRenew?: boolean;
}

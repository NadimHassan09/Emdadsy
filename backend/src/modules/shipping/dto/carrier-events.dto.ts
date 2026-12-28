import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

/** FIN-0209: stop or restart carrier updates for one order. The reason length is checked in the service. */
export class SetCarrierUpdatesDto {
  @IsBoolean()
  enabled!: boolean;

  @IsString()
  @MaxLength(500)
  reason!: string;
}

/** A staff member looked at a flagged carrier event. */
export class ReviewCarrierEventDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** D-168: may this carrier collect a lira COD? The value and the reason are checked in the service. */
export class SetProviderLiraCodDto {
  @IsBoolean()
  allowed!: boolean;

  @IsString()
  @MaxLength(500)
  reason!: string;
}

/** M1-01b (FIN-0220): switch one carrier's webhook updates on or off. The reason length is checked in the service. */
export class SetProviderWebhooksDto {
  @IsBoolean()
  enabled!: boolean;

  @IsString()
  @MaxLength(500)
  reason!: string;
}

import { IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength, ValidateIf } from 'class-validator';

import { STAFF_MOVEMENT_LABEL_KEYS } from '../../shipping/movement-labels';

/** M1-01b (D-127): a staff entry in the shipment-movement log. The status never changes. */
export class AddMovementEntryDto {
  /** One of the built-in staff labels (movement-labels.ts). */
  @ValidateIf((o: AddMovementEntryDto) => o.labelKey !== undefined || o.customLabel === undefined)
  @IsString()
  @IsIn([...STAFF_MOVEMENT_LABEL_KEYS])
  labelKey?: string;

  /**
   * One-off custom movement text (never added to the label list). Exactly one of `labelKey` and
   * `customLabel` is accepted; 3-120 characters after trimming (the service re-checks).
   */
  @ValidateIf((o: AddMovementEntryDto) => o.customLabel !== undefined)
  @IsString()
  @MinLength(3)
  @MaxLength(400)
  customLabel?: string;

  /** Free staff comment, internal (the client sees the label only). Trimmed, at most 500 characters. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;

  /**
   * D-145 (owner 2026-12-18): show the comment to the client too. Off when not sent (older callers and
   * every comment written before D-145 stay internal). Failed attempts always stay internal.
   */
  @IsOptional()
  @IsBoolean()
  commentForClient?: boolean;
}

/** M1-03 (D-135): "Mark followed up" with an optional internal note (at most 500 characters). */
export class MarkFollowedUpDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

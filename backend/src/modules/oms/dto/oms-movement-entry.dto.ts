import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

import { STAFF_MOVEMENT_LABEL_KEYS } from '../../shipping/movement-labels';

/** M1-01b (D-127): a staff entry in the shipment-movement log. The status never changes. */
export class AddMovementEntryDto {
  /** One of the built-in staff labels (movement-labels.ts). */
  @IsString()
  @IsIn([...STAFF_MOVEMENT_LABEL_KEYS])
  labelKey!: string;

  /** Free staff comment, internal (the client sees the label only). Trimmed, at most 500 characters. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

/** M1-03 (D-135): "Mark followed up" with an optional internal note (at most 500 characters). */
export class MarkFollowedUpDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

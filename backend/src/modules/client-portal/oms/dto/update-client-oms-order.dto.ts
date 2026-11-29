import { OmsPaymentMethod } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsDateString, IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

import { optionalStreetTransform } from '../../../../common/utils/optional-street';
import { IsRecipientName, IsRecipientPhone } from '../../../../common/validators/is-recipient-contact';

/** What a client may change on an order that the admin has not approved yet. */
export class UpdateClientOmsOrderDto {
  @IsOptional()
  @IsDateString()
  requiredShipDate?: string;

  @IsOptional()
  @IsString()
  @IsRecipientName()
  recipientName?: string;

  @IsOptional()
  @IsString()
  @IsRecipientPhone()
  recipientPhone?: string;

  @IsOptional()
  @IsString()
  city?: string;

  @IsOptional()
  @IsString()
  district?: string;

  @IsOptional()
  @IsString()
  addressLine1?: string;

  /** M2-08: optional; blank becomes null, which clears the street. */
  @IsOptional()
  @Transform(optionalStreetTransform)
  @IsString()
  addressLine2?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Notes must be at most 500 characters.' })
  notes?: string;

  @IsOptional()
  @IsEnum(OmsPaymentMethod)
  paymentMethod?: OmsPaymentMethod;
}

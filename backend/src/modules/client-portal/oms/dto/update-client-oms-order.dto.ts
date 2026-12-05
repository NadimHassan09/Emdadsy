import { OmsPaymentMethod } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsDateString, IsEnum, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';

import { optionalStreetTransform } from '../../../../common/utils/optional-street';
import { IsRecipientName, IsRecipientPhone } from '../../../../common/validators/is-recipient-contact';
import { CreateClientOmsOrderLineDto } from './create-client-oms-order.dto';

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

  /**
   * M1-07 (D-131.1): the complete new product list. The client may change it until the admin approves
   * the order. The COD amount is never typed by a client: it follows the lines.
   */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateClientOmsOrderLineDto)
  lines?: CreateClientOmsOrderLineDto[];
}

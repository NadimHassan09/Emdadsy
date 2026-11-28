import { TrimString } from '../../../common/validators/trim-string';
import { IsOptional, IsString, Length } from 'class-validator';

export class CreateWarehouseDto {
  @TrimString()
  @IsString()
  @Length(1, 200, { message: 'Name is required and cannot be blank.' })
  name!: string;

  @IsOptional()
  @IsString()
  @Length(1, 50)
  code?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  city?: string;

  @IsOptional()
  @IsString()
  @Length(2, 3)
  country?: string;
}

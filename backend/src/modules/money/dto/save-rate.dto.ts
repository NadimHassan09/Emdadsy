import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class SaveRateDto {
  /** NEW lira for one dollar, as typed: "138.50". The service checks the number and its limits. */
  @IsString()
  @MaxLength(20)
  newSypPerUsd!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;

  /** The person answered "Yes, this is right" to a change of more than 25%. */
  @IsOptional()
  @IsBoolean()
  confirmBigChange?: boolean;
}

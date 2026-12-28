import { IsBoolean, IsIn, IsString, MaxLength } from 'class-validator';

export class SwitchCurrencyDto {
  @IsIn(['USD', 'SYP_NEW'])
  to!: 'USD' | 'SYP_NEW';

  @IsString()
  @MaxLength(20)
  typed!: string;

  @IsBoolean()
  acceptWarnings!: boolean;
}

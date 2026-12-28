import { IsBoolean, IsIn, IsOptional, IsString, IsUrl, Matches, MaxLength, ValidateIf } from 'class-validator';

const isCustom = (dto: RateApiDto) => dto.kind === 'custom';

export class RateApiDto {
  @IsIn(['central_bank', 'custom'])
  kind!: 'central_bank' | 'custom';

  @ValidateIf(isCustom)
  @IsString()
  @Matches(/\S/, { message: 'Give the service a name. / اكتب اسم الخدمة.' })
  @MaxLength(80)
  name?: string;

  /** Public https addresses only; the reader checks where the name points to. */
  @ValidateIf(isCustom)
  @IsUrl({ require_protocol: true, protocols: ['https'], require_tld: false }, { message: 'The address must start with https://. / يجب أن يبدأ العنوان بـ https://.' })
  @MaxLength(2000)
  url?: string;

  /** Place of the number in the answer, for example "rates.SYP". */
  @ValidateIf(isCustom)
  @Matches(/^\S+$/, { message: 'Write the place of the number, for example rates.SYP. / اكتب مكان الرقم، مثل rates.SYP.' })
  @MaxLength(200)
  path?: string;

  @IsOptional()
  @Matches(/^[A-Za-z0-9-]*$/, { message: 'The key name has letters, digits and dashes only. / اسم المفتاح أحرف وأرقام وشرطات فقط.' })
  @MaxLength(80)
  keyHeader?: string;

  /** Left out: the saved key is used, if the address is the same. */
  @IsOptional()
  @Matches(/^[\x21-\x7e]([\x20-\x7e]*[\x21-\x7e])?$/, { message: 'The key has characters that cannot be sent. / يحتوي المفتاح على رموز لا يمكن إرسالها.' })
  @MaxLength(2000)
  key?: string;

  @IsOptional()
  @IsBoolean()
  oldLira?: boolean;
}

export class RateModeDto {
  @IsIn(['manual', 'api'])
  mode!: 'manual' | 'api';

  /** The number the person was asked about before turning to the API. */
  @IsOptional()
  @IsString()
  @MaxLength(20)
  expectedRate?: string;
}

import {
  countryDisplayName,
  normalizeArabicIndicDigits,
} from '../../../common/validators/recipient-contact';

const EXAMPLE = 'Example: recipientPhone "944123456" (or "0944123456") with countryCode "963".';
const SY_MOBILE_PREFIXES = '090, 093, 094, 095, 096, 098 or 099';

/**
 * D-148: why the client API refused a recipient phone, in words a developer can act on.
 * Describes the shape of the number (digit count, prefix) and never repeats the number itself.
 */
export function explainRecipientPhoneRefusal(
  raw: string,
  countryIso: string,
  callingCode: string,
): string {
  const digits = normalizeArabicIndicDigits(raw ?? '').replace(/\D/g, '');
  const iso = (countryIso || '').toUpperCase();
  let national = digits.startsWith('00') ? digits.slice(2) : digits;
  if (callingCode && national.startsWith(callingCode) && national.length > callingCode.length + 6) {
    national = national.slice(callingCode.length);
  }
  national = national.replace(/^0+/, '');

  if (iso === 'SY') {
    if (national.length >= 17) {
      return `recipientPhone has ${digits.length} digits: it looks like two phone numbers joined together. Send one phone number only. ${EXAMPLE}`;
    }
    if (national.startsWith('9')) {
      if (national.length !== 9) {
        return `recipientPhone is not a valid Syrian mobile number: it has ${national.length} digits after 963 and the leading 0, but a Syrian mobile number has exactly 9 (starting with 9). Check for a missing or extra digit. ${EXAMPLE}`;
      }
      return `recipientPhone is not a valid Syrian mobile number: it starts with 0${national.slice(0, 2)}, which is not an accepted Syrian mobile prefix (${SY_MOBILE_PREFIXES}). Check the number with the recipient. ${EXAMPLE}`;
    }
    if (national.length === 10) {
      return `recipientPhone is not a valid Syrian number: it has 10 digits that do not start with 9 (for example a Turkish or other foreign mobile). If the recipient's phone is not Syrian, set countryCode to that country's dialing code (for example "90" for Turkey); otherwise send the Syrian mobile. ${EXAMPLE}`;
    }
    return `recipientPhone is not a valid Syrian phone number (${national.length} digits after 963 and the leading 0). Send the recipient's mobile number: 9 digits starting with 9. ${EXAMPLE}`;
  }

  const country = countryDisplayName(iso, 'en') || iso;
  return `recipientPhone is not a valid phone number for ${country} (countryCode "${callingCode}", ${national.length} digits after the country code). Check the number, or if the recipient is in Syria set countryCode to "963". ${EXAMPLE}`;
}

/** Why a rate could not be read. The screen turns the code into words; the message is for the log. */
export type RateApiErrorCode =
  | 'address_refused'
  | 'redirect_refused'
  | 'unreachable'
  | 'timeout'
  | 'too_big'
  | 'key_refused'
  | 'service_error'
  | 'not_json'
  | 'no_value'
  | 'not_a_number'
  | 'out_of_range'
  | 'old_lira'
  | 'page_changed';

export class RateApiError extends Error {
  constructor(
    readonly code: RateApiErrorCode,
    message: string,
    /** Only for `old_lira`: the number divided by 100, offered to the person. */
    readonly dividedRate?: string,
  ) {
    super(message);
    this.name = 'RateApiError';
  }
}

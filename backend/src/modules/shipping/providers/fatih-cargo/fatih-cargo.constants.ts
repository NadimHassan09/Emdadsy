export { FATIH_CARGO_CODE } from '../../shipping.constants';

/** Store API v2 base (Bearer fc_live_…). */
export const FATIH_CARGO_BASE_URL = process.env.FATIH_CARGO_BASE_URL?.trim() || 'https://fatihcargo.com/api/v2';

export const FATIH_CARGO_DEFAULT_NAME = 'الفاتح للشحن (Fatih Cargo)';

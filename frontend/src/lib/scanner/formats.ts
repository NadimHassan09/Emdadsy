/** Barcode formats, named as the browser's Barcode Detection API names them. */
export type ScanFormat =
  | 'qr_code'
  | 'code_128'
  | 'code_39'
  | 'code_93'
  | 'codabar'
  | 'ean_13'
  | 'ean_8'
  | 'itf'
  | 'upc_a'
  | 'upc_e'
  | 'data_matrix'
  | 'pdf417'
  | 'aztec';

const ONE_D: readonly ScanFormat[] = ['code_128', 'code_39', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf'];

/** Waybills and orders: the waybill QR plus the 1D codes carriers print. */
export const ORDER_SCAN_FORMATS: readonly ScanFormat[] = ['qr_code', ...ONE_D];

/** Product scanner, live camera: 1D product codes only (as before M2-06). */
export const PRODUCT_LIVE_FORMATS: readonly ScanFormat[] = ONE_D;

/** Product scanner, photo or uploaded file: try everything (as before M2-06). */
export const PRODUCT_PHOTO_FORMATS: readonly ScanFormat[] = [
  ...ONE_D,
  'code_93',
  'codabar',
  'qr_code',
  'data_matrix',
  'pdf417',
];

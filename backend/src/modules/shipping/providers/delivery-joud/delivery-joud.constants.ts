export { DELIVERY_JOUD_CODE } from '../../shipping.constants';

/** Olivery / Deliveroo Joud JSON-RPC host (live; no sandbox identified). */
export const DELIVERY_JOUD_BASE_URL = process.env.DELIVERY_JOUD_BASE_URL?.trim() || 'https://deliveroojoud.olivery.io';

/** Default Odoo DB name used in Postman samples. */
export const DELIVERY_JOUD_DEFAULT_DB = 'deliveroojoud';

export const DELIVERY_JOUD_DEFAULT_NAME = 'Delivery Joud (Deliveroo Joud)';

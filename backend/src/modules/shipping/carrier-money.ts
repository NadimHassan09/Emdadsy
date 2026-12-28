import { DELIVERY_JOUD_CODE } from './shipping.constants';

/**
 * D-161: may this carrier collect new lira from a customer? `allowed` is the super admin's own answer
 * (`shipping_providers.lira_cod_allowed`); null means the built-in one: yes, except Joud's direct connection, whose
 * request has an amount and no currency, so nobody can say what its driver would collect.
 */
export function mayCollectLira(providerCode: string, allowed: boolean | null): boolean {
  return allowed ?? providerCode !== DELIVERY_JOUD_CODE;
}

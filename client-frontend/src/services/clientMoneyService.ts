import type { FormCurrency } from '../../../shared/lib/order-form-currency';
import { apiClient } from './apiClient';

/** D-162: the currency new orders are in now. Nothing else about money is asked here: no rate, no date. */
export async function fetchOrderCurrency(): Promise<FormCurrency> {
  const { data } = await apiClient.get<{ currency: FormCurrency }>('/money/order-currency');
  return data.currency;
}

/** Asked again whenever the page is shown, so a page opened before the switch notices it. */
export const ORDER_CURRENCY_QUERY = {
  queryKey: ['client', 'order-currency'],
  queryFn: fetchOrderCurrency,
  staleTime: 0,
  refetchOnMount: 'always',
  refetchOnWindowFocus: 'always',
} as const;

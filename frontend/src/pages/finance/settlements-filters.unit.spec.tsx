// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearListUiCache } from '../../../../shared/design-system-next/hooks/listUiCache';

const settlementsApi = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn() }));
vi.mock('../../api/settlements', () => ({ SettlementsApi: settlementsApi }));
vi.mock('../../api/companies', () => ({
  CompaniesApi: { list: vi.fn(async () => [{ id: 'c1', name: 'Client One' }]) },
}));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'viewer' } }) }));
vi.mock('../../components/ToastProvider', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));

import { SettlementsPage } from './SettlementsPage';

function mount(path = '/finance/settlements') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <SettlementsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const statusSelect = () =>
  screen.getAllByRole('combobox').find((s) => (s as HTMLSelectElement).options[0]?.textContent === 'All') as HTMLSelectElement;

beforeEach(() => {
  for (const k of ['draft', 'applied']) clearListUiCache(`filters:/finance/settlements:${k}`);
  settlementsApi.list.mockReset();
  settlementsApi.list.mockResolvedValue({ items: [], total: 0, totals: null });
});
afterEach(cleanup);

describe('Settlements filters stay until Reset filters', () => {
  it('keeps the status filter after a remount and clears it on Reset', async () => {
    const first = mount();
    await waitFor(() => expect(settlementsApi.list).toHaveBeenCalled());
    const sel = statusSelect();
    const option = Array.from(sel.options).find((o) => o.value)!.value;
    fireEvent.change(sel, { target: { value: option } });
    await waitFor(() =>
      expect(settlementsApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ status: option, page: 1 })),
    );
    first.unmount();

    mount();
    expect(statusSelect().value).toBe(option);
    await waitFor(() =>
      expect(settlementsApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ status: option })),
    );

    fireEvent.click(screen.getByTestId('settlements-reset-filters'));
    expect(statusSelect().value).toBe('');
    await waitFor(() =>
      expect(settlementsApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ status: undefined })),
    );
  });

  it('a link from the dashboard (?status=) wins over the saved filter', async () => {
    mount('/finance/settlements?status=issued');
    await waitFor(() =>
      expect(settlementsApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'issued' })),
    );
  });
});

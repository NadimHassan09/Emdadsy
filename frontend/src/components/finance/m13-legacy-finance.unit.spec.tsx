// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const features = vi.fn();
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ user: { role: 'super_admin' } }) }));
vi.mock('../../hooks/useFinanceFeatures', () => ({ useFinanceFeatures: () => features() }));

import { LegacyHistory, RetiredPage } from './LegacyFinance';

afterEach(cleanup);

const show = (on: boolean) => {
  features.mockReturnValue({ settlementsEnabled: on });
  render(
    <MemoryRouter>
      <LegacyHistory>
        <p>old rows</p>
      </LegacyHistory>
      <RetiredPage>
        <p>old form</p>
      </RetiredPage>
    </MemoryRouter>,
  );
};

describe('Milestone 13 retired finance pages', () => {
  it('FIN-0130 with the switch off the old pages are unchanged', () => {
    show(false);
    expect(screen.getByText('old rows')).toBeInTheDocument();
    expect(screen.getByText('old form')).toBeInTheDocument();
    expect(screen.queryByTestId('legacy-finance-notice')).toBeNull();
  });

  it('FIN-0130 FIN-0175 with the switch on history stays readable and creation pages are gone', () => {
    show(true);
    expect(screen.getByText('old rows')).toBeInTheDocument();
    expect(screen.queryByText('old form')).toBeNull();
    expect(screen.getAllByTestId('legacy-finance-notice')).toHaveLength(2);
  });
});

import { liraReleased } from './lira-ready';

/**
 * D-161 point 7: production refuses new orders in lira until the release is ready. Staging runs with
 * NODE_ENV=production too, so without a rule of its own nobody could test a lira order there.
 */
describe('who may switch new orders to lira before the release is ready', () => {
  const server = (id?: string) => ({ NODE_ENV: 'production', ...(id === undefined ? {} : { BACKUP_ENV_ID: id }) });

  it('production refuses', () => {
    expect(liraReleased(false, server('production'))).toBe(false);
  });

  it('staging may, although it runs in production mode', () => {
    expect(liraReleased(false, server('staging'))).toBe(true);
    expect(liraReleased(false, server(' staging '))).toBe(true);
  });

  it.each([undefined, '', 'default', 'stage', 'Staging', 'production-staging', 'not-staging'])(
    'a server whose name is %p refuses: only the exact word opens it',
    (id) => {
      expect(liraReleased(false, server(id))).toBe(false);
    },
  );

  it('a developer computer and the tests may', () => {
    expect(liraReleased(false, { NODE_ENV: 'development' })).toBe(true);
    expect(liraReleased(false, { NODE_ENV: 'test' })).toBe(true);
  });

  it('once the release is ready, production may too', () => {
    expect(liraReleased(true, server('production'))).toBe(true);
  });
});

/**
 * Fake-carrier testing (owner request 2026-12-07): every carrier's base URL can be pointed at a local
 * fake through an environment variable, like SENA_EXPRESS_BASE_URL and SILA_SY_BASE_URL already could.
 * Without the variable the live URL is used, unchanged.
 */
describe('carrier base URL override', () => {
  const vars = ['BABEL_BASE_URL', 'FATIH_CARGO_BASE_URL', 'DELIVERY_JOUD_BASE_URL'];
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    jest.resetModules();
    for (const v of vars) saved[v] = process.env[v];
  });
  afterEach(() => {
    for (const v of vars) {
      if (saved[v] === undefined) delete process.env[v];
      else process.env[v] = saved[v];
    }
  });

  it('defaults stay the live URLs', () => {
    for (const v of vars) delete process.env[v];
    expect(require('./babel-express/babel-express.http-client').BABEL_BASE_URL).toBe(
      'https://www.babel-express.com/api/v1/webservice.php',
    );
    expect(require('./fatih-cargo/fatih-cargo.constants').FATIH_CARGO_BASE_URL).toBe('https://fatihcargo.com/api/v2');
    expect(require('./delivery-joud/delivery-joud.constants').DELIVERY_JOUD_BASE_URL).toBe(
      'https://deliveroojoud.olivery.io',
    );
  });

  it('the environment variable points the client at a fake', () => {
    process.env.BABEL_BASE_URL = 'http://fake:4010/babel/api/v1/webservice.php';
    process.env.FATIH_CARGO_BASE_URL = 'http://fake:4010/fatih/api/v2';
    process.env.DELIVERY_JOUD_BASE_URL = 'http://fake:4010/joud';
    expect(require('./babel-express/babel-express.http-client').BABEL_BASE_URL).toBe(process.env.BABEL_BASE_URL);
    expect(require('./fatih-cargo/fatih-cargo.constants').FATIH_CARGO_BASE_URL).toBe(process.env.FATIH_CARGO_BASE_URL);
    expect(require('./delivery-joud/delivery-joud.constants').DELIVERY_JOUD_BASE_URL).toBe(process.env.DELIVERY_JOUD_BASE_URL);
  });
});

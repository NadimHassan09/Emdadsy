import { ShippingProviderRegistry, BABEL_EXPRESS_CODE } from './shipping-provider.registry';
import { BabelExpressAdapter } from './providers/babel-express/babel-express.adapter';
import { BabelExpressHttpClient } from './providers/babel-express/babel-express.http-client';

describe('ShippingProviderRegistry', () => {
  it('registers Babel Express by code', () => {
    const adapter = new BabelExpressAdapter(new BabelExpressHttpClient());
    const silaMock = { code: 'SILA_SY' } as any;
    const joudMock = { code: 'DELIVERY_JOUD' } as any;
    const fatihMock = { code: 'FATIH_CARGO' } as any;
    const mockCarrier = { code: 'MOCK_CARRIER' } as any;
    const registry = new ShippingProviderRegistry(
      adapter,
      silaMock,
      joudMock,
      fatihMock,
      mockCarrier,
    );
    expect(registry.has(BABEL_EXPRESS_CODE)).toBe(true);
    expect(registry.get(BABEL_EXPRESS_CODE).code).toBe(BABEL_EXPRESS_CODE);
    expect(() => registry.get('UNKNOWN')).toThrow(/not registered/i);
    // D-169: Sena is retired.
    expect(registry.listCodes()).not.toContain('SENA_EXPRESS');
  });
});

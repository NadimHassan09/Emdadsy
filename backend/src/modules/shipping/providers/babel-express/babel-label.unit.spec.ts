import { BabelExpressAdapter } from './babel-express.adapter';
import { BabelExpressHttpClient } from './babel-express.http-client';

describe('BabelExpressAdapter.getLabel', () => {
  const credentials = { username: 'u', password: 'p' } as any;
  const make = (response: unknown) => {
    const http = { post: jest.fn().mockResolvedValue(response) } as unknown as jest.Mocked<BabelExpressHttpClient>;
    return { http, adapter: new BabelExpressAdapter(http) };
  };

  it('reads the PDF from the `base64` field', async () => {
    const { adapter, http } = make({ status: 'success', base64: ' JVBERi0x ' });
    const label = await adapter.getLabel(credentials, '260303139882');
    expect(label).toEqual({ pdfBase64: 'JVBERi0x', contentType: 'application/pdf' });
    expect(http.post).toHaveBeenCalledWith('getAWBPdf', credentials, { awb: '260303139882' });
  });

  it('still accepts the older `pdf` field as a fallback', async () => {
    const { adapter } = make({ status: 'success', pdf: 'OLDPDF' });
    const label = await adapter.getLabel(credentials, '1');
    expect(label?.pdfBase64).toBe('OLDPDF');
  });
});

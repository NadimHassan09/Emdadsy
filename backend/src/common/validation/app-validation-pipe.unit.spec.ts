/**
 * D-147: body validation errors keep their message list unchanged and add a `fields` map
 * (field path → what is wrong), so an API client can see every bad field at once.
 */
import { BadRequestException, ValidationPipe } from '@nestjs/common';

import { ExternalCreateOmsOrderDto } from '../../modules/client-portal/external-api/dto/external-create-oms-order.dto';
import { APP_VALIDATION_OPTIONS, AppValidationPipe } from './app-validation-pipe';

const meta = { type: 'body' as const, metatype: ExternalCreateOmsOrderDto, data: '' };

const body = {
  externalOrderId: 'EXT-1',
  requiredShipDate: '2026-12-18',
  recipientName: 'Omar Khaled',
  countryCode: '963',
  recipientPhone: '+963944123456',
  paymentMethod: 'COD',
  address: { governorate: '', city: 'x', neighborhood: 'y' },
  lines: [{ sku: '', quantity: 1, unitPrice: 1 }],
  unexpected: 1,
};

async function responseOf(pipe: ValidationPipe) {
  try {
    await pipe.transform(JSON.parse(JSON.stringify(body)), meta);
  } catch (err) {
    expect(err).toBeInstanceOf(BadRequestException);
    return (err as BadRequestException).getResponse() as {
      message: string[];
      fields?: Record<string, string>;
      statusCode: number;
    };
  }
  throw new Error('expected a validation error');
}

describe('D-147 AppValidationPipe', () => {
  it('keeps the same message list as the stock pipe', async () => {
    const stock = await responseOf(new ValidationPipe(APP_VALIDATION_OPTIONS));
    const ours = await responseOf(new AppValidationPipe(APP_VALIDATION_OPTIONS));
    expect(ours.message).toEqual(stock.message);
    expect(ours.statusCode).toBe(400);
  });

  it('adds one entry per bad field, nested paths included', async () => {
    const ours = await responseOf(new AppValidationPipe(APP_VALIDATION_OPTIONS));
    expect(ours.fields).toBeDefined();
    expect(ours.fields!.recipientPhone).toMatch(/digits only/);
    expect(ours.fields!['address.governorate']).toMatch(/Governorate is required/);
    expect(ours.fields!['lines[0].sku']).toMatch(/SKU is required/);
    expect(ours.fields!.unexpected).toMatch(/should not exist/);
  });

  it('a valid body passes', async () => {
    const pipe = new AppValidationPipe(APP_VALIDATION_OPTIONS);
    const ok = { ...body, recipientPhone: '944123456', address: { governorate: 'a', city: 'b', neighborhood: 'c' }, lines: [{ sku: 'S', quantity: 1, unitPrice: 1 }] } as Record<string, unknown>;
    delete ok.unexpected;
    await expect(pipe.transform(ok, meta)).resolves.toBeInstanceOf(ExternalCreateOmsOrderDto);
  });
});

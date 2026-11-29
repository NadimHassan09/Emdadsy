import 'reflect-metadata';

import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { CreateClientOmsOrderDto } from './create-client-oms-order.dto';

describe('CreateClientOmsOrderDto addressLine2 validation (F-04, optional since M2-08)', () => {
  const baseValidPayload = {
    requiredShipDate: '2026-10-30',
    recipientName: 'Ahmad Mohamad',
    recipientPhone: '+963944123456',
    city: 'Damascus',
    district: 'Mezzeh',
    addressLine2: 'Al-Jalaa Street, Building 14, Floor 3',
    paymentMethod: 'COD',
    lines: [
      {
        productId: 'a1b2c3d4-e5f6-7a8b-9c0d-1e2f3a4b5c6d',
        requestedQuantity: 5,
      },
    ],
  };

  const streetErrors = async (payload: Record<string, unknown>) => {
    const dto = plainToInstance(CreateClientOmsOrderDto, payload);
    const errors = await validate(dto);
    return { dto, errors: errors.filter((e) => e.property === 'addressLine2') };
  };

  it('accepts a long addressLine2 and trims it', async () => {
    const { dto, errors } = await streetErrors({ ...baseValidPayload, addressLine2: ' 12345678901 ' });
    expect(errors).toHaveLength(0);
    expect(dto.addressLine2).toBe('12345678901');
  });

  it('accepts a missing addressLine2 (M2-08: the street is optional)', async () => {
    const { addressLine2: _, ...payloadWithoutAddressLine2 } = baseValidPayload;
    const { errors } = await streetErrors(payloadWithoutAddressLine2);
    expect(errors).toHaveLength(0);
  });

  it('turns a whitespace-only addressLine2 into null', async () => {
    const { dto, errors } = await streetErrors({ ...baseValidPayload, addressLine2: '            ' });
    expect(errors).toHaveLength(0);
    expect(dto.addressLine2).toBeNull();
  });

  it('accepts a 10-character addressLine2', async () => {
    const { dto, errors } = await streetErrors({ ...baseValidPayload, addressLine2: '1234567890' });
    expect(errors).toHaveLength(0);
    expect(dto.addressLine2).toBe('1234567890');
  });

  it('accepts a short padded addressLine2 and trims it', async () => {
    const { dto, errors } = await streetErrors({ ...baseValidPayload, addressLine2: '   123456   ' });
    expect(errors).toHaveLength(0);
    expect(dto.addressLine2).toBe('123456');
  });

  it('still refuses an addressLine2 that is not text', async () => {
    const { errors } = await streetErrors({ ...baseValidPayload, addressLine2: 12345 });
    expect(errors.length).toBeGreaterThan(0);
  });
});

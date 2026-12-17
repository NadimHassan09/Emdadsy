import { BadRequestException, ValidationPipe } from '@nestjs/common';
import {
  COD_ADJUSTMENT_REASON_MESSAGE,
  CreateCodAdjustmentDto,
  REASON_TOO_LONG_MESSAGE,
  ZERO_COD_REASON_REQUIRED_MESSAGE,
  ZeroCodAfterDeliveryDto,
} from './cod.dto';

/**
 * Staging check 2026-12-17: "Set COD to 0" with no reason answered "reason must be shorter than or
 * equal to 500 characters". The pipe stops at the first error, so the required check must run first.
 * Same settings as main.ts.
 */
const pipe = new ValidationPipe({
  whitelist: true,
  transform: true,
  forbidNonWhitelisted: true,
  forbidUnknownValues: true,
  stopAtFirstError: true,
  validationError: { target: false, value: false },
  transformOptions: { enableImplicitConversion: false, exposeDefaultValues: true },
});

async function messageFor(metatype: new () => object, body: unknown): Promise<string | null> {
  try {
    await pipe.transform(body, { type: 'body', metatype });
    return null;
  } catch (err) {
    const res = (err as BadRequestException).getResponse() as { message: string[] | string };
    return Array.isArray(res.message) ? res.message.join('; ') : res.message;
  }
}

describe('COD reason messages', () => {
  describe('ZeroCodAfterDeliveryDto (D-142)', () => {
    it.each([
      ['no reason field', {}],
      ['empty reason', { reason: '' }],
      ['spaces only', { reason: '   ' }],
      ['too short', { reason: 'ab' }],
      ['not text', { reason: 12 }],
      ['null', { reason: null }],
    ])('%s → "a reason is required"', async (_label, body) => {
      expect(await messageFor(ZeroCodAfterDeliveryDto, body)).toBe(ZERO_COD_REASON_REQUIRED_MESSAGE);
    });

    it('over 500 characters → the length message', async () => {
      expect(await messageFor(ZeroCodAfterDeliveryDto, { reason: 'x'.repeat(501) })).toBe(REASON_TOO_LONG_MESSAGE);
    });

    it('a real reason passes, trimmed; exactly 500 characters passes', async () => {
      const ok = (await pipe.transform({ reason: '  broken on arrival  ' }, { type: 'body', metatype: ZeroCodAfterDeliveryDto })) as ZeroCodAfterDeliveryDto;
      expect(ok.reason).toBe('broken on arrival');
      expect(await messageFor(ZeroCodAfterDeliveryDto, { reason: 'x'.repeat(500) })).toBeNull();
    });
  });

  describe('CreateCodAdjustmentDto (FIN-0049, same order fix)', () => {
    it('no reason → "a reason is required", not the length message', async () => {
      expect(await messageFor(CreateCodAdjustmentDto, { amount: -2 })).toBe(COD_ADJUSTMENT_REASON_MESSAGE);
    });
    it('over 500 characters → the length message', async () => {
      expect(await messageFor(CreateCodAdjustmentDto, { amount: -2, reason: 'x'.repeat(501) })).toBe(REASON_TOO_LONG_MESSAGE);
    });
    it('amount and reason given → passes', async () => {
      expect(await messageFor(CreateCodAdjustmentDto, { amount: -2, reason: 'carrier short paid' })).toBeNull();
    });
  });
});

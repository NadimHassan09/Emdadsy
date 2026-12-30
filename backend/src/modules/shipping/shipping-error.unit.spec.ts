import {
  classifyShippingError,
  mayCreateShipment,
  packShippingError,
  phoneTail,
  unpackShippingError,
  visibleShippingError,
} from './shipping-error';

describe('classifyShippingError', () => {
  it('maps a timeout to ambiguous and blocks retry', () => {
    const error = classifyShippingError('timeout waiting for carrier response', {
      correlationId: 'OMS-1',
    });
    expect(error.category).toBe('ambiguous');
    expect(error.retrySafe).toBe(false);
    expect(error.field).toBeNull();
    expect(error.code).toBe('SHIPMENT_AMBIGUOUS');
  });

  it('does not relabel a coverage error as a fee-currency mismatch', () => {
    const error = classifyShippingError('courier_not_available_for_area', {
      codCurrency: 'USD',
      quoteCurrency: 'SYP',
    });
    expect(error.field).toBeNull();
    expect(error.message).toBe('courier_not_available_for_area');
    expect(error.message).not.toContain('quote currency');
  });

  it('keeps a COD capability rejection on the currency field', () => {
    const error = classifyShippingError('USD collection is not supported for this service.', {
      codCurrency: 'USD',
      quoteCurrency: 'SYP',
    });
    expect(error.field).toBe('currency');
    expect(error.message).toContain('not supported');
    expect(error.message).not.toContain('quote currency');
  });

  // D-189: Sila takes a COD only in the currency of the courier's fee, and says to read the code, not the text.
  describe("the COD and the courier's fee are in different currencies", () => {
    const arabic = 'عملة التحصيل تختلف عن عملة أجرة الشركة';

    it("knows Sila's code when its text is Arabic, and says what happened in both languages", () => {
      const error = classifyShippingError(arabic, { carrierErrorCode: 'currency_mismatch', codCurrency: 'USD', originalCurrency: 'USD' });
      expect([error.code, error.field, error.retrySafe]).toEqual(['SHIPMENT_CURRENCY', 'currency', true]);
      expect(error.message).toMatch(/different currencies/);
      expect(error.messageAr).toMatch(/عملتين مختلفتين/);
    });

    it.each([
      ['by its code', arabic, 'currency_mismatch'],
      ['by its text', 'COD currency USD does not match carrier quote currency SYP', undefined],
    ])('a dollar order, %s: another courier, or collect in the currency of the fee', (_name, text, carrierErrorCode) => {
      const error = classifyShippingError(text, { carrierErrorCode, codCurrency: 'USD', originalCurrency: 'USD' });
      expect(error.requiredAction).toBe("Choose a courier whose price is in the COD's currency, or collect the COD in the currency of this courier's price. Save, then send again.");
      expect(error.requiredActionAr).toBe('اختر ناقلاً سعره بعملة التحصيل، أو حصّل المبلغ بعملة سعر هذا الناقل. احفظ، ثم أعد الإرسال.');
    });

    it('a lira order: only another carrier, because its COD never changes currency', () => {
      const error = classifyShippingError(arabic, { carrierErrorCode: 'currency_mismatch', codCurrency: 'SYP', originalCurrency: 'SYP_NEW' });
      expect([error.field, error.requiredAction]).toEqual(['provider', 'Choose another carrier for this lira order, save, then send again.']);
    });

    it('another code of the carrier changes nothing', () => {
      expect(classifyShippingError('x', { carrierErrorCode: 'courier_busy' }).code).not.toBe('SHIPMENT_CURRENCY');
    });
  });

  it('maps a province area to receiverNeighborhood', () => {
    const error = classifyShippingError('recipient.area_id is a whole province', {
      receiverNeighborhood: 'حمص',
    });
    expect(error.field).toBe('receiverNeighborhood');
    expect(error.currentValue).toBe('حمص');
  });

  it('maps a Babel sender payer rejection to shippingPayer', () => {
    const error = classifyShippingError('Payer as sender is not available', { payer: 'sender' });
    expect(error.field).toBe('shippingPayer');
    expect(error.currentValue).toBe('sender');
  });

  it('maps a missing sender neighbourhood separately from the receiver', () => {
    const error = classifyShippingError('sender neighbourhood could not be resolved');
    expect(error.field).toBe('senderNeighborhood');
  });

  it('maps a receiver phone separately from the sender phone', () => {
    expect(classifyShippingError('receiver phone is invalid').field).toBe('receiverPhone');
    expect(classifyShippingError('sender phone is invalid').field).toBe('senderPhone');
  });

  it('packs a field the admin screen can read', () => {
    const error = classifyShippingError('COD amount is below the carrier minimum of 1000', {
      codAmount: 26,
      codCurrency: 'SYP',
    });
    const packed = packShippingError(error);
    expect(visibleShippingError(packed)).toContain('1000');
    expect(unpackShippingError(packed)?.shippingField).toBe('codAmount');
    expect(phoneTail('+963944123456')).toBe('456');
  });
});

describe('mayCreateShipment', () => {
  it('refuses a second create while an ambiguous attempt is unconfirmed', () => {
    expect(
      mayCreateShipment({
        hasCreated: false,
        ambiguousOutstanding: true,
        acknowledged: false,
      }),
    ).toEqual({ allow: false, reason: 'ambiguous' });
  });

  it('allows create after the admin confirms no shipment exists', () => {
    expect(
      mayCreateShipment({
        hasCreated: false,
        ambiguousOutstanding: true,
        acknowledged: true,
      }).allow,
    ).toBe(true);
  });

  it('blocks when a created row already exists', () => {
    expect(
      mayCreateShipment({
        hasCreated: true,
        ambiguousOutstanding: false,
        acknowledged: true,
      }).reason,
    ).toBe('created');
  });

  it('still blocks a replacement while the current Babel shipment is created and cancellation is unconfirmed', () => {
    expect(
      mayCreateShipment({
        hasCreated: true,
        ambiguousOutstanding: false,
        acknowledged: false,
      }),
    ).toEqual({ allow: false, reason: 'created' });
  });
});

/** Custom one-off staff movement (D-137.2). Mocks only. */
import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { OmsOrderStatus } from '@prisma/client';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';

import { AuthPrincipal } from '../../common/auth/current-user.types';
import { contactSignal } from '../shipping/contact-failure-follow-up';
import { storedRowToEvent, toClientMovementEvent } from '../shipping/movement-events';
import { STAFF_MOVEMENT_LABELS } from '../shipping/movement-labels';
import { AddMovementEntryDto } from './dto/oms-movement-entry.dto';
import { OmsOrdersService } from './oms-orders.service';

const staff: AuthPrincipal = {
  id: 'user-admin',
  email: 'admin@test.com',
  role: 'super_admin',
  companyId: null,
  tenantScope: 'all',
  authorizedCompanyIds: [],
};

function makeOrders(status: OmsOrderStatus) {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    omsOrder: {
      findUnique: jest.fn().mockResolvedValue({ outboundOrderId: 'out-1' }),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    outboundOrder: { update: jest.fn() },
    carrierShipment: {
      findFirst: jest.fn().mockResolvedValue({ id: 'ship-1', providerCode: 'BABEL_EXPRESS', externalAwb: 'E', trackingNumber: 'A' }),
      findUnique: jest.fn(),
    },
    carrierShipmentEvent: { create: jest.fn().mockResolvedValue({ id: 'ev-1' }) },
  };
  const prisma = { $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };
  const events = { record: jest.fn().mockResolvedValue(undefined) };
  const realtime = { emitOmsOrderEvent: jest.fn() };
  const svc = Object.create(OmsOrdersService.prototype) as OmsOrdersService & Record<string, unknown>;
  Object.assign(svc, { prisma, events, realtime, autoReturn: { cancelUnconfirmedDraftReturns: jest.fn() } });
  const order = { id: 'oms-1', companyId: 'c1', status, outboundOrderId: 'out-1', lines: [] };
  (svc as unknown as { resolveOrder: unknown }).resolveOrder = jest.fn().mockResolvedValue(order);
  return { svc, tx, events };
}

describe('D-137.2 custom one-off movement', () => {
  it('accepts a custom text: stored once as a staff entry, status untouched, trimmed', async () => {
    const { svc, tx, events } = makeOrders(OmsOrderStatus.out_for_delivery);
    await svc.addMovementEntry('oms-1', staff, { customLabel: '  Customer asked to wait  ', comment: ' internal ' });
    expect(tx.carrierShipmentEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        eventType: 'staff_entry',
        normalizedStatus: 'custom_movement',
        eventDescription: 'Customer asked to wait',
        sourceType: 'staff',
        isCarrierEvent: false,
        notes: 'internal',
      }),
    });
    expect(events.record).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ eventType: 'order.movement_entry', payload: expect.objectContaining({ labelKey: 'custom_movement' }) }),
    );
    expect(tx.omsOrder.update).not.toHaveBeenCalled();
    expect(tx.omsOrder.updateMany).not.toHaveBeenCalled();
    expect(tx.outboundOrder.update).not.toHaveBeenCalled();
  });

  it('works without a comment', async () => {
    const { svc, tx } = makeOrders(OmsOrderStatus.shipped);
    await svc.addMovementEntry('oms-1', staff, { customLabel: 'Parcel re-labelled' });
    expect(tx.carrierShipmentEvent.create.mock.calls[0][0].data.notes).toBeNull();
  });

  it('refuses both a label and a custom text, and refuses neither', async () => {
    const { svc, tx } = makeOrders(OmsOrderStatus.out_for_delivery);
    await expect(svc.addMovementEntry('oms-1', staff, { labelKey: 'delivery_postponed', customLabel: 'Something' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.addMovementEntry('oms-1', staff, {})).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.carrierShipmentEvent.create).not.toHaveBeenCalled();
  });

  it('enforces 3 to 120 characters after trimming', async () => {
    const { svc, tx } = makeOrders(OmsOrderStatus.out_for_delivery);
    await expect(svc.addMovementEntry('oms-1', staff, { customLabel: '  ab  ' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.addMovementEntry('oms-1', staff, { customLabel: 'x'.repeat(121) })).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.carrierShipmentEvent.create).not.toHaveBeenCalled();
    await svc.addMovementEntry('oms-1', staff, { customLabel: 'abc' });
    await svc.addMovementEntry('oms-1', staff, { customLabel: 'x'.repeat(120) });
    expect(tx.carrierShipmentEvent.create).toHaveBeenCalledTimes(2);
  });

  it('strips phone numbers and emails from the custom text (not stored raw)', async () => {
    const { svc, tx } = makeOrders(OmsOrderStatus.out_for_delivery);
    await svc.addMovementEntry('oms-1', staff, { customLabel: 'Called 0944123456 or mail a.b@example.com' });
    const text = tx.carrierShipmentEvent.create.mock.calls[0][0].data.eventDescription as string;
    expect(text).not.toMatch(/0944123456|a\.b@example\.com/);
    expect(text).toContain('[phone removed]');
    expect(text).toContain('[email removed]');
  });

  it('a text that is only a phone number is refused after stripping when too short is impossible, but still stored without the digits', async () => {
    const { svc, tx } = makeOrders(OmsOrderStatus.out_for_delivery);
    await svc.addMovementEntry('oms-1', staff, { customLabel: '0944123456' });
    expect(tx.carrierShipmentEvent.create.mock.calls[0][0].data.eventDescription).not.toMatch(/\d{6}/);
  });

  it('is not added to the label list', () => {
    expect(STAFF_MOVEMENT_LABELS.some((l) => (l.key as string) === 'custom_movement')).toBe(false);
  });

  it('DTO: exactly one of the two fields', async () => {
    const ok1 = await validate(plainToInstance(AddMovementEntryDto, { customLabel: 'Custom thing' }));
    const ok2 = await validate(plainToInstance(AddMovementEntryDto, { labelKey: 'delivery_postponed' }));
    const bad = await validate(plainToInstance(AddMovementEntryDto, {}));
    const short = await validate(plainToInstance(AddMovementEntryDto, { customLabel: 'a' }));
    const unknown = await validate(plainToInstance(AddMovementEntryDto, { labelKey: 'nope' }));
    expect(ok1).toHaveLength(0);
    expect(ok2).toHaveLength(0);
    expect(bad.length).toBeGreaterThan(0);
    expect(short.length).toBeGreaterThan(0);
    expect(unknown.length).toBeGreaterThan(0);
  });

  it('D-135: a custom text never counts as a contact failure or a postponement, even when it says so', () => {
    const row = {
      id: 'r1',
      isCarrierEvent: false,
      eventType: 'staff_entry',
      normalizedStatus: 'custom_movement',
      eventDescription: 'Customer not answering, phone off, postponed',
      createdAt: new Date(),
    };
    expect(contactSignal(row)).toBeNull();
  });

  it('shows as the title with the Staff source, and the client sees the text without the comment', () => {
    const event = storedRowToEvent({
      id: 'r1',
      createdAt: new Date('2026-12-07T10:00:00Z'),
      eventType: 'staff_entry',
      normalizedStatus: 'custom_movement',
      eventDescription: 'Parcel re-labelled',
      notes: 'internal note',
      isCarrierEvent: false,
      sourceType: 'staff',
    });
    expect(event.title).toBe('Parcel re-labelled');
    expect(event.sourceKind).toBe('staff');
    expect(event.labelAr).toBe('Parcel re-labelled');
    expect(event.labelEn).toBe('Parcel re-labelled');
    const client = toClientMovementEvent(event);
    expect(client.title).toBe('Parcel re-labelled');
    expect(client.notes).toBeNull();
  });
});

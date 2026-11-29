import 'reflect-metadata';

import { PrismaClient } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { UpdateOmsOrderDto } from './dto/oms-order.dto';
import { composeDestinationAddress } from './oms-order.mapper';
import { UpdateClientOmsOrderDto } from '../client-portal/oms/dto/update-client-oms-order.dto';
import { ExternalOmsAddressDto } from '../client-portal/external-api/dto/external-create-oms-order.dto';
import { resolveSyriaAddress } from '../client-portal/external-api/syria-address';
import { preflightCarrierShipment } from '../shipping/shipping-preflight';
import { BABEL_EXPRESS_CODE } from '../shipping/shipping.constants';

/**
 * M2-08 E3 — LOCAL ONLY. Re-checks every real order's street against the new rules.
 * Runs only when PRODLIKE_DATABASE_URL points at the local production copy (never in CI,
 * never against production). Prints counts only — no customer data leaves the machine.
 *
 *   PRODLIKE_DATABASE_URL=postgresql://…@127.0.0.1:15432/wms_prodlike npx jest m2-08-optional-street.prodlike
 */
const url = process.env.PRODLIKE_DATABASE_URL;
const run = url && /127\.0\.0\.1|localhost/.test(url) ? describe : describe.skip;

run('M2-08 E3 — real orders against the optional-street rules (local copy)', () => {
  jest.setTimeout(300_000);
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url } } });
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('no real order is refused because of its street, and carrier addresses stay clean', async () => {
    const orders = await prisma.omsOrder.findMany({
      select: { city: true, district: true, addressLine1: true, addressLine2: true },
    });
    expect(orders.length).toBeGreaterThan(0);

    let refusedByStreet = 0;
    let dirtyCarrierAddress = 0;
    let babelStoppedWithoutHint = 0;
    let babelStopped = 0;

    for (const o of orders) {
      const street = o.addressLine2;
      const checks = await Promise.all([
        validate(plainToInstance(UpdateOmsOrderDto, { addressLine2: street })),
        validate(plainToInstance(UpdateClientOmsOrderDto, { addressLine2: street })),
        validate(
          plainToInstance(ExternalOmsAddressDto, {
            governorate: 'x',
            city: 'x',
            neighborhood: 'x',
            street: street ?? undefined,
          }),
        ),
      ]);
      const streetErrors = checks
        .flat()
        .filter((e) => e.property === 'addressLine2' || e.property === 'street')
        // the external API keeps its 200-character maximum on purpose (A8)
        .filter((e) => !(e.constraints && Object.keys(e.constraints).every((k) => k === 'maxLength')));
      const resolved = resolveSyriaAddress({
        governorate: o.city ?? undefined,
        city: o.district ?? undefined,
        neighborhood: o.addressLine1 ?? undefined,
        street: street ?? undefined,
      });
      const resolverStreetError = !resolved.ok && Object.keys(resolved.fields).some((k) => /street/i.test(k));
      if (streetErrors.length > 0 || resolverStreetError) refusedByStreet++;

      const address = composeDestinationAddress({
        addressLine1: o.addressLine1 ?? undefined,
        district: o.district ?? undefined,
        city: o.city ?? undefined,
        addressLine2: street ?? undefined,
      });
      // Only what our code could add; a comma the client typed inside the street is their text.
      if (/\bundefined\b|\bnull\b/i.test(address)) dirtyCarrierAddress++;

      const babel = preflightCarrierShipment({
        providerCode: BABEL_EXPRESS_CODE,
        reference: 'E3',
        receiverName: 'x',
        receiverPhone: '944000111',
        receiverCity: o.city,
        receiverNeighborhood: o.addressLine1,
        receiverAddress: address,
        senderName: 'x',
        senderPhone: '0996003448',
        senderNeighborhoodId: 436,
        weightKg: 1,
        payer: 'sender',
        codAmount: 0,
        codCurrency: 'USD',
        pickupType: 'address',
      });
      if (!babel.ok) {
        babelStopped++;
        if (!/neighbo|street|الحي|الشارع/i.test(JSON.stringify(babel))) babelStoppedWithoutHint++;
      }
    }

    // eslint-disable-next-line no-console
    console.log(
      `E3: ${orders.length} orders, refused by street ${refusedByStreet}, dirty carrier address ${dirtyCarrierAddress}, ` +
        `Babel stopped ${babelStopped} (without a hint ${babelStoppedWithoutHint})`,
    );
    expect(refusedByStreet).toBe(0);
    expect(dirtyCarrierAddress).toBe(0);
    expect(babelStoppedWithoutHint).toBe(0);
  });
});

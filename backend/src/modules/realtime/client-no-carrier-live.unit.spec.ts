import * as jwt from 'jsonwebtoken';

import { RealtimeGateway } from './realtime.gateway';
import { RealtimeService } from './realtime.service';
import { clientCompanyRoomName, companyRoomName } from './realtime-socket-auth';

/** Owner rule: a client never learns of the carrier. Staff and clients of one company share the company room. */
describe('live order messages: staff get the carrier, clients do not', () => {
  const company = '11111111-1111-4111-8111-111111111111';

  function setup() {
    const sent: Array<{ to: string; except?: string; event: string; body: Record<string, any> }> = [];
    const io = {
      to: (to: string) => ({
        emit: (event: string, body: never) => void sent.push({ to, event, body }),
        except: (except: string) => ({ emit: (event: string, body: never) => void sent.push({ to, except, event, body }) }),
      }),
    };
    const service = Object.create(RealtimeService.prototype) as RealtimeService;
    Object.assign(service, {
      io, syncMode: { emitLegacy: () => true }, notify: () => undefined, scheduleDashboard: () => undefined, log: { warn: jest.fn(), debug: jest.fn() },
    });
    const forClients = () => sent.filter((s) => s.to === clientCompanyRoomName(company));
    const forStaff = () => sent.filter((s) => s.to === companyRoomName(company) && s.except === clientCompanyRoomName(company));
    return { service, sent, forClients, forStaff };
  }

  it('an outbound order update', () => {
    const { service, sent, forClients, forStaff } = setup();
    service.emitOutboundOrderUpdated(company, {
      orderId: 'o1', status: 'shipped', reason: 'shipping_details_saved',
      listItem: { id: 'o1', status: 'shipped', carrier: 'Babel Express', trackingNumber: '260303380991' },
    });
    expect(sent).toHaveLength(2);
    expect(forStaff()[0].body.listItem).toMatchObject({ carrier: 'Babel Express', trackingNumber: '260303380991' });
    expect(forClients()[0].body).toMatchObject({ orderId: 'o1', status: 'shipped', companyId: company, listItem: { id: 'o1', status: 'shipped' } });
    expect(JSON.stringify(forClients())).not.toMatch(/babel|260303380991|"carrier"/i);
  });

  it('a carrier return event: the client is told the order changed, not by whom', () => {
    const { service, forClients, forStaff } = setup();
    service.emitOmsReturnEvent(company, { returnId: 'r1', status: 'requested', event: 'carrier.return_stage_updated', omsOrderId: 'o1' });
    expect(forStaff()[0].body.event).toBe('carrier.return_stage_updated');
    expect(forClients()[0].body).toMatchObject({ returnId: 'r1', omsOrderId: 'o1', event: 'shipment.return_stage_updated' });
  });

  /** The other half: a client socket outside the clients' room would get the staff message. */
  it.each([
    ['client', true],
    ['staff', false],
  ])('a %s socket is in the clients room: %s', async (kind, inClientsRoom) => {
    const secret = 'unit-test-secret-0123456789';
    const isClient = kind === 'client';
    const user = {
      id: '22222222-2222-4222-8222-222222222222', role: isClient ? 'client_staff' : 'wh_manager', status: 'active',
      companyId: isClient ? company : null, email: null,
    };
    const rooms: string[] = [];
    const socket = {
      id: 's', data: {}, join: (room: string) => void rooms.push(room), disconnect: jest.fn(),
      handshake: { auth: { token: jwt.sign({ sub: user.id, ...(isClient ? { typ: 'client', companyId: company } : {}) }, secret), companyId: company } },
    };
    const gateway = new RealtimeGateway(
      { get: () => secret } as never,
      { user: { findUnique: async () => user } } as never,
      { resolvePrincipalTenant: async () => ({ activeCompanyId: company }) } as never,
      {} as never,
      { handleConnect: () => undefined } as never,
    );
    await gateway.handleConnection(socket as never);
    expect(rooms).toContain(companyRoomName(company));
    expect(rooms.includes(clientCompanyRoomName(company))).toBe(inClientsRoom);
  });
});

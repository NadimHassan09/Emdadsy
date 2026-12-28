import { ShippingApi, type ShippingProviderAdminView } from '../../api/shipping';
import { CarrierReasonSwitch } from './CarrierReasonSwitch';

/**
 * M1-01b (FIN-0220, D-023): the per-carrier "Webhook updates" switch on the Carriers page.
 * While it is off the carrier's webhooks are stored and shown in the movement log but never applied
 * to an order, and turning it back on does not replay them. A reason (3 to 500 characters) is required
 * and the change is audited. Only super_admin and wh_manager may change it (the page passes `canMutate`).
 */
export function CarrierWebhookSwitch(props: { provider: ShippingProviderAdminView; canMutate: boolean; isArabic?: boolean }) {
  return (
    <CarrierReasonSwitch
      {...props}
      testId="carrier-webhook"
      title={['Webhook updates', 'تحديثات الويب هوك']}
      enabled={props.provider.webhooksEnabled !== false}
      offBadge={['Webhooks off', 'الويب هوك متوقف']}
      whenOn={{
        state: ['On. This carrier\u2019s webhooks update the orders.', 'مفعّلة. تحديثات الويب هوك من هذه الشركة تغيّر الطلبات.'],
        ask: ['Switch off webhook updates?', 'إيقاف تحديثات الويب هوك؟'],
        explain: [
          'new webhooks will be stored and shown in the movement log, but will not change any order. The change is recorded in the audit log.',
          'ستُخزَّن التحديثات الجديدة وتظهر في حركة الشحنة دون تغيير أي طلب. يُسجَّل التغيير في سجل التدقيق.',
        ],
        done: ['Webhook updates switched off for this carrier.', 'تم إيقاف تحديثات الويب هوك لهذه الشركة.'],
      }}
      whenOff={{
        state: [
          'Off. Webhooks are stored and shown in the movement log, but never change an order.',
          'متوقفة. تُخزَّن التحديثات وتظهر في حركة الشحنة، ولا تغيّر أي طلب.',
        ],
        ask: ['Switch on webhook updates?', 'تشغيل تحديثات الويب هوك؟'],
        explain: [
          'webhooks will change orders again. Updates received while it was off stay recorded and are not replayed.',
          'ستعود التحديثات لتغيير الطلبات. تبقى التحديثات التي وصلت أثناء الإيقاف مسجّلة ولا يُعاد تطبيقها.',
        ],
        done: ['Webhook updates switched on for this carrier.', 'تم تشغيل تحديثات الويب هوك لهذه الشركة.'],
      }}
      save={({ on, reason }) => ShippingApi.setProviderWebhooks(props.provider.code, { enabled: on, reason })}
    />
  );
}

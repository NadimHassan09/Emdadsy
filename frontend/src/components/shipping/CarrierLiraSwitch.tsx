import { ShippingApi, type ShippingProviderAdminView } from '../../api/shipping';
import { CarrierReasonSwitch } from './CarrierReasonSwitch';

/**
 * D-168: may this carrier collect a COD in lira? Off is also the emergency brake: the next lira COD for this carrier is
 * refused before anything is sent to it. Only a super admin changes it (`canMutate`); others see the state.
 */
export function CarrierLiraSwitch(props: { provider: ShippingProviderAdminView; canMutate: boolean; isArabic?: boolean }) {
  return (
    <CarrierReasonSwitch
      {...props}
      testId="carrier-lira"
      title={['May collect lira', 'تحصيل الليرة']}
      enabled={props.provider.liraCodAllowed !== false}
      offBadge={['Lira off', 'الليرة متوقفة']}
      whenOn={{
        state: ['On. Orders with a COD in lira can be sent with this carrier.', 'مفعّل. يمكن إرسال الطلبات ذات التحصيل بالليرة مع هذا الناقل.'],
        ask: ['Stop collecting lira with this carrier?', 'إيقاف تحصيل الليرة مع هذا الناقل؟'],
        explain: [
          'orders with a COD in lira will be refused before they are sent. Dollar orders and prepaid orders are still sent. Shipments already sent do not change.',
          'ستُرفض الطلبات ذات التحصيل بالليرة قبل إرسالها. تبقى طلبات الدولار والطلبات المدفوعة مسبقاً تُرسل كالمعتاد. لا تتغير الشحنات المُرسلة سابقاً.',
        ],
        done: ['This carrier no longer collects lira.', 'لم يعد هذا الناقل يحصّل الليرة.'],
      }}
      whenOff={{
        state: ['Off. Orders with a COD in lira are refused for this carrier. Dollar and prepaid orders are sent.', 'متوقف. تُرفض الطلبات ذات التحصيل بالليرة لهذا الناقل. تُرسل طلبات الدولار والطلبات المدفوعة مسبقاً.'],
        ask: ['Let this carrier collect lira?', 'السماح لهذا الناقل بتحصيل الليرة؟'],
        explain: [
          'the exact lira amount of the order is sent, as new lira. Switch it on only after the carrier confirmed that it collects lira.',
          'يُرسل مبلغ الطلب بالليرة كما هو، بالليرة الجديدة. فعّله فقط بعد أن يؤكد الناقل أنه يحصّل الليرة.',
        ],
        done: ['This carrier now collects lira.', 'أصبح هذا الناقل يحصّل الليرة.'],
      }}
      save={({ on, reason }) => ShippingApi.setProviderLiraCod(props.provider.code, { allowed: on, reason })}
    />
  );
}

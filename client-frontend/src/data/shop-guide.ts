import type { FormCurrency } from '../../../shared/lib/order-form-currency';

/**
 * D-190: what every shop user reads once, as soon as new orders are in new Syrian pounds. The first screen says that
 * nothing is needed for what they already have; each of the others is for one way of adding orders. It is written for
 * people who are not technical; the only technical part is the text they give to an AI tool or to their developer.
 *
 * It is not shown while new orders are in dollars: a shop that follows it then is refused.
 * Never write who delivers the orders, an exchange rate, or how Emdad sets its prices.
 */
export type GuideText = { ar: string; en: string };

export type GuideStep = {
  key: 'general' | 'api' | 'excel' | 'hand';
  title: GuideText;
  lead: GuideText;
  /** The points are steps to follow in this order. */
  ordered?: boolean;
  points: GuideText[];
};

/** A new `id` shows the guide again to everyone. The id is saved on the account, as the admin's "What's new" note is. */
export const SHOP_GUIDE = { id: '2027-01-01-lira-guide' };

/** `whatsNewSeen` undefined: the server did not say, so the guide waits for an answer that does. */
export const notSeenYet = (user: { whatsNewSeen?: string | null } | null): boolean =>
  !!user && user.whatsNewSeen !== undefined && user.whatsNewSeen !== SHOP_GUIDE.id;

/** `currency`: what new orders are in now; undefined while it is not known. */
export const shouldShowShopGuide = (user: { whatsNewSeen?: string | null } | null, currency: FormCurrency | undefined): boolean =>
  notSeenYet(user) && currency === 'SYP';

export const SHOP_GUIDE_STEPS: GuideStep[] = [
  {
    key: 'general',
    title: { ar: 'الطلبات الجديدة أصبحت بالليرة السورية الجديدة', en: 'New orders are now in new Syrian pounds' },
    lead: {
      ar: 'لا يلزمك فعل أي شيء لحسابك أو لطلباتك الموجودة. من الآن، كل طلب جديد تضيفه يكون سعره بالليرة الجديدة (SYP).',
      en: 'You don’t need to do anything for your account or the orders you already have. From now on, every new order you add is priced in new pounds (SYP).',
    },
    points: [
      { ar: 'كل 100 ليرة قديمة تساوي ليرة جديدة واحدة.', en: '100 old pounds are 1 new pound.' },
      { ar: 'طلباتك القديمة بالدولار تبقى بالدولار.', en: 'Your older orders in dollars stay in dollars.' },
      {
        ar: 'الصفحات التالية تشرح كل طريقة لإضافة الطلبات. يكفيك قراءة الطريقة التي تستخدمها.',
        en: 'The next pages explain each way of adding orders. You only need the one you use.',
      },
    ],
  },
  {
    key: 'api',
    title: { ar: 'إذا كان موقعك يرسل الطلبات تلقائياً (API)', en: 'If your website sends orders by itself (API)' },
    lead: {
      ar: 'هذه الصفحة فقط لمن ربط موقعه أو برنامجه مع إمداد. إذا كنت تضيف طلباتك بنفسك فاضغط «التالي».',
      en: 'Only for shops whose website or program is connected to Emdad. If you add your orders yourself, press Next.',
    },
    ordered: true,
    points: [
      { ar: 'اضغط «نسخ النص».', en: 'Press “Copy the text”.' },
      {
        ar: 'الصقه في أداة الذكاء الاصطناعي التي تعدّل بها موقعك، مثل ChatGPT أو Claude، أو أرسله إلى المبرمج.',
        en: 'Paste it into the AI tool you use for your website, such as ChatGPT or Claude, or send it to your developer.',
      },
      { ar: 'أجب عن أسئلته، ثم جرّب طلباً واحداً قبل البقية.', en: 'Answer its questions, then try one order before the rest.' },
      {
        ar: 'حتى يتم ذلك، تُرفض الطلبات التي يرسلها موقعك، ويمكنك إضافتها بنفسك من هنا.',
        en: 'Until this is done, orders your website sends are refused. You can add them here yourself.',
      },
    ],
  },
  {
    key: 'excel',
    title: { ar: 'إذا كنت ترفع الطلبات من ملف Excel', en: 'If you upload orders from an Excel file' },
    lead: {
      ar: 'تحتاج إلى ملف جديد، لأن الملف القديم كان بالدولار. الفرق الوحيد هو عمود السعر:',
      en: 'You need a new file, because the old one was in dollars. Only the price column is different:',
    },
    ordered: true,
    points: [
      { ar: 'افتح «الطلبات الإلكترونية» واضغط «استيراد»، ثم «تنزيل القالب».', en: 'Open Online orders, press Import, then Download template.' },
      {
        ar: 'املأ الملف كالمعتاد، واكتب الأسعار بالليرة الجديدة وبدون كسور، مثل 1500.',
        en: 'Fill it in as usual. Write the prices in new pounds without decimals, for example 1500.',
      },
      { ar: 'لا تنسخ الأسعار من ملف قديم، لأنها بالدولار.', en: 'Do not copy prices from an old file: they are in dollars.' },
      {
        ar: 'إذا رفعت الملف القديم بالخطأ، فلن يُضاف أي طلب وستخبرك الصفحة بذلك.',
        en: 'If you upload the old file by mistake, no order is added and the page tells you.',
      },
    ],
  },
  {
    key: 'hand',
    title: { ar: 'إذا كنت تضيف الطلبات بنفسك', en: 'If you add orders yourself' },
    lead: {
      ar: 'الخطوات نفسها. الفرق أن السعر أصبح بالليرة الجديدة، ويظهر SYP بجانبه:',
      en: 'The steps are the same. The price is now in new pounds, and SYP is written next to it:',
    },
    points: [
      { ar: 'اكتب سعر القطعة بدون كسور، مثل 1500.', en: 'Write the price of one item without decimals, for example 1500.' },
      { ar: 'الطلب المدفوع مسبقاً لا يحتاج إلى سعر.', en: 'A prepaid order needs no price.' },
    ],
  },
];

const EXAMPLE = `{
  "externalOrderId": "SHOP-12345",
  "paymentMethod": "COD",
  "currency": "SYP",
  "lines": [{ "sku": "SKU-100", "quantity": 2, "unitPrice": 1500 }]
}`;

/**
 * The text a shop gives to its AI tool or developer. The rules are those of `external-oms.service.ts`. The question
 * about the store's own prices comes first: writing SYP next to a dollar price would turn 45 dollars into 45 pounds.
 */
export const SHOP_API_PROMPT: GuideText = {
  en: `My online store sends its orders to Emdad through the Emdad API. Please update my store's code for one change.

WHAT CHANGED
Every new order must now be in new Syrian pounds (SYP). Emdad refuses an order in US dollars, or one without a currency.

FIRST, ASK ME
In which currency are the prices in my store now? Wait for my answer.
- New Syrian pounds: send them as they are.
- Old Syrian pounds: divide by 100 (100 old pounds = 1 new pound).
- US dollars: ask me for my prices in new pounds, or for the exchange rate to use. Never choose a rate yourself, and never send a dollar number as if it were pounds.

THEN CHANGE THE CODE
Find the request that creates an order: POST .../oms/orders
1. Add "currency": "SYP" to every order.
2. Send every "unitPrice" in new Syrian pounds, as a whole number without decimals. Quantity x unitPrice must be a whole number too.
3. If "paymentMethod" is Prepaid, leave "unitPrice" out.
4. If my store reads orders back from Emdad, show each amount with the "currency" of its own order. Older orders are still in USD. Never add USD and SYP together.

The parts of an order that matter here:
${EXAMPLE}

DO NOT CHANGE
- The other fields, such as the customer's name, phone and address.
- The order number "externalOrderId": keep the same number for the same order, or it may be added twice.
- The API key and secret. Never ask me for the secret and never show it.

WHEN YOU FINISH
- Show me what you changed, in simple words.
- Show me the full text of one example order before anything is sent, so I can check the price.
- If Emdad refuses an order, read "fields" in its answer: it says what to correct. A refused order was not saved, so it can be sent again.`,
  ar: `متجري الإلكتروني يرسل الطلبات إلى إمداد عن طريق Emdad API. أرجو تعديل كود المتجر لأجل تغيير واحد.

ما الذي تغيّر
يجب أن يكون كل طلب جديد بالليرة السورية الجديدة (SYP). يرفض إمداد أي طلب بالدولار أو بدون عملة.

اسألني أولاً
بأي عملة أسعار متجري الآن؟ انتظر جوابي.
- بالليرة السورية الجديدة: أرسلها كما هي.
- بالليرة السورية القديمة: اقسم على 100 (كل 100 ليرة قديمة = ليرة جديدة واحدة).
- بالدولار: اطلب مني الأسعار بالليرة الجديدة أو سعر الصرف الذي تستخدمه. لا تختر سعر صرف بنفسك، ولا ترسل رقماً بالدولار على أنه ليرة.

ثم عدّل الكود
ابحث عن الطلب الذي ينشئ الطلبية: POST .../oms/orders
1. أضف "currency": "SYP" إلى كل طلب.
2. أرسل كل "unitPrice" بالليرة السورية الجديدة رقماً صحيحاً بدون كسور. حاصل الكمية × unitPrice رقم صحيح أيضاً.
3. إذا كان "paymentMethod" هو Prepaid فلا ترسل "unitPrice".
4. إذا كان متجري يقرأ الطلبات من إمداد، فاعرض كل مبلغ مع "currency" الخاصة بطلبه. الطلبات القديمة ما زالت بالدولار USD. لا تجمع USD مع SYP أبداً.

الأجزاء المهمة من الطلب:
${EXAMPLE}

لا تغيّر
- بقية الحقول، مثل اسم الزبون وهاتفه وعنوانه.
- رقم الطلب "externalOrderId": أبقِ الرقم نفسه للطلب نفسه، وإلا فقد يُضاف مرتين.
- مفتاح API والسر. لا تطلب مني السر ولا تعرضه.

عندما تنتهي
- اشرح لي ما غيّرته بكلمات بسيطة.
- اعرض لي نص طلب كامل كمثال قبل إرسال أي شيء، حتى أتأكد من السعر.
- إذا رفض إمداد طلباً، فاقرأ "fields" في الرد، ففيه ما يجب تصحيحه. الطلب المرفوض لم يُحفظ، لذلك يمكن إرساله من جديد.`,
};

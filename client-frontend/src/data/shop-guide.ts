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
      { ar: 'اضغط «نسخ النص». لا تحتاج إلى قراءته كاملاً.', en: 'Press “Copy the text”. You don’t need to read all of it.' },
      {
        ar: 'الصقه في أداة الذكاء الاصطناعي التي تعدّل بها موقعك، مثل ChatGPT أو Claude، أو أرسله إلى المبرمج.',
        en: 'Paste it into the AI tool you use for your website, such as ChatGPT or Claude, or send it to your developer.',
      },
      { ar: 'أجب عن أسئلته. سيطلب منك تجربة طلب واحد قبل البقية.', en: 'Answer its questions. It will ask you to try one order before the rest.' },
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
  "requiredShipDate": "2027-02-15",
  "recipientName": "محمد أحمد",
  "countryCode": "963",
  "recipientPhone": "944123456",
  "paymentMethod": "COD",
  "currency": "SYP",
  "address": { "governorate": "حلب", "city": "أتارب", "neighborhood": "أرناز" },
  "lines": [{ "sku": "SKU-100", "quantity": 2, "unitPrice": 1500 }]
}`;

/**
 * The text a shop gives to its AI tool or developer. What it says about the API is checked against the API itself in
 * `shop-ai-prompt.unit.spec.ts` (backend). It asks for the currency of the store's prices before any change, because
 * writing SYP next to a dollar price would turn 45 dollars into 45 pounds. Keep both languages line by line the same.
 */
export const SHOP_API_PROMPT: GuideText = {
  en: `You are a senior developer. I own an online store and I am not technical, so explain everything in simple words.

GOAL
My store sends its orders to Emdad through the Emdad API. Emdad now accepts new orders only in new Syrian pounds (SYP), not in US dollars. Update my store's code so that its orders are accepted with the right price. Emdad collects from my customer exactly the price you send, so a wrong price is worse than an order that was not sent.

THE EMDAD API NOW
- Create an order: POST https://client.emdadsy.com/api/v1/oms/orders, with the headers X-API-Key and X-API-Secret, as my code does today.
- "currency": "SYP" is required on every order. An order in USD, or without a currency, is refused.
- "unitPrice" is the price of one item in new pounds: a whole number, without decimals.
- If "paymentMethod" is "Prepaid", leave "unitPrice" out.
- A refused order gets HTTP 400, and "error.fields" says what to correct. It was not saved.
- Sending the same "externalOrderId" again never adds a second order.
- Each order you read back has its own "currency". Older orders stay in USD.
Example:
${EXAMPLE}

STEP 1: LOOK FIRST
Change nothing yet. Find every place that sends orders to Emdad, or shows amounts that come back from it. Tell me in a few lines how the price is calculated today.
If my store uses a ready-made plugin that you cannot change, tell me, and write a message I can send to its maker.

STEP 2: ASK ME
In which currency are the prices in my store? Show me one product with its price, and wait for my answer.
- New pounds: send the price as it is.
- Old pounds: divide by 100.
- US dollars: ask me for the exchange rate, and keep it in one setting that I can change. Never choose a rate yourself.

STEP 3: MAKE THE CHANGE
- Calculate the price in one place, and use it for every order.
- Round the price of one item to a whole pound.
- If a price or the rate is missing, do not send the order. Tell me.
- Never send a dollar number as pounds: 45 dollars must not become 45 pounds.
- Never add USD and SYP together.
- Leave the rest as it is: customer details, "externalOrderId" and the API key. Never show the API secret.

STEP 4: TEST WITHOUT SENDING
Show me a table with the expected and the real result of the cases that fit my store:
1. 2 items at 1500 new pounds: the customer pays 3000.
2. 150000 old pounds: "unitPrice" is 1500.
3. A price in dollars: the price x my rate, as a whole number.
4. A Prepaid order: "currency" is "SYP", and there is no "unitPrice".
Then show me the full text of one order from my store.

STEP 5: ONE REAL ORDER
Every order you send is a real order. Ask me first, send only one, and wait while I check its price in the Emdad portal. After my yes, turn it on for all orders.
Then list the orders that Emdad refused before this change, and ask me which ones to send again. I may have added some by hand.

When you finish, tell me what you changed and how to undo it.`,
  ar: `أنت مبرمج خبير. أنا صاحب متجر إلكتروني ولست مبرمجاً، لذلك اشرح لي كل شيء بكلمات بسيطة.

الهدف
متجري يرسل الطلبات إلى إمداد عن طريق Emdad API. أصبح إمداد يقبل الطلبات الجديدة بالليرة السورية الجديدة (SYP) فقط، وليس بالدولار. عدّل كود متجري حتى تُقبل طلباته بالسعر الصحيح. يحصّل إمداد من زبوني السعر الذي ترسله تماماً، لذلك السعر الخاطئ أسوأ من طلب لم يُرسل.

واجهة إمداد الآن
- إنشاء طلب: POST https://client.emdadsy.com/api/v1/oms/orders مع X-API-Key و X-API-Secret في الـ headers، كما يفعل الكود اليوم.
- العملة "currency": "SYP" إلزامية في كل طلب. يُرفض الطلب بعملة USD أو بدون عملة.
- السعر "unitPrice" هو سعر القطعة الواحدة بالليرة الجديدة: رقم صحيح بدون كسور.
- إذا كان "paymentMethod" هو "Prepaid" فلا ترسل "unitPrice".
- الطلب المرفوض يرجع HTTP 400، وفي "error.fields" ما يجب تصحيحه. هذا الطلب لم يُحفظ.
- إرسال "externalOrderId" نفسه مرة أخرى لا يضيف طلباً ثانياً أبداً.
- كل طلب تقرؤه من إمداد له "currency" خاصة به. الطلبات القديمة تبقى بعملة USD.
مثال:
${EXAMPLE}

الخطوة 1: افحص أولاً
لا تغيّر شيئاً بعد. ابحث عن كل مكان يرسل الطلبات إلى إمداد أو يعرض مبالغ راجعة منه. اشرح لي في بضعة أسطر كيف يُحسب السعر اليوم.
إذا كان متجري يستخدم إضافة جاهزة لا يمكنك تعديلها، فأخبرني واكتب لي رسالة أرسلها إلى صاحب الإضافة.

الخطوة 2: اسألني
بأي عملة الأسعار في متجري؟ اعرض لي منتجاً واحداً مع سعره، وانتظر جوابي.
- ليرة جديدة: أرسل السعر كما هو.
- ليرة قديمة: اقسم على 100.
- دولار: اطلب مني سعر الصرف، واحفظه في إعداد واحد أستطيع تغييره. لا تختر سعر صرف بنفسك أبداً.

الخطوة 3: نفّذ التعديل
- احسب السعر في مكان واحد، واستخدمه لكل الطلبات.
- قرّب سعر القطعة إلى ليرة صحيحة.
- إذا كان السعر أو سعر الصرف غير موجود فلا ترسل الطلب، وأخبرني.
- لا ترسل رقماً بالدولار على أنه ليرة: 45 دولاراً لا تصبح 45 ليرة.
- لا تجمع USD مع SYP أبداً.
- اترك الباقي كما هو: بيانات الزبون و "externalOrderId" ومفتاح API. لا تعرض سر API أبداً.

الخطوة 4: اختبر بدون إرسال
اعرض لي جدولاً فيه النتيجة المتوقعة والنتيجة الفعلية للحالات التي تناسب متجري:
1. قطعتان بسعر 1500 ليرة جديدة: يدفع الزبون 3000.
2. سعر 150000 ليرة قديمة: يصبح "unitPrice" هو 1500.
3. سعر بالدولار: السعر × سعر الصرف الذي أعطيتك إياه، رقماً صحيحاً.
4. طلب Prepaid: فيه "currency" بقيمة "SYP" وليس فيه "unitPrice".
ثم اعرض لي نص طلب كامل من متجري.

الخطوة 5: طلب حقيقي واحد
كل طلب ترسله هو طلب حقيقي. اسألني أولاً، وأرسل طلباً واحداً فقط، وانتظر حتى أتأكد من سعره في بوابة إمداد. بعد موافقتي شغّل التعديل لكل الطلبات.
ثم اعرض لي الطلبات التي رفضها إمداد قبل هذا التعديل، واسألني أيها ترسله من جديد، فربما أضفت بعضها بيدي.

عندما تنتهي، أخبرني بما غيّرته وكيف نتراجع عنه.`,
};

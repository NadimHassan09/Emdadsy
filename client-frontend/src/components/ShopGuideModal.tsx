import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactElement } from 'react';

import { Button, Modal } from '@ds';

import { SHOP_GUIDE, SHOP_GUIDE_STEPS, notSeenYet, shopApiPrompt, shouldShowShopGuide, type GuideStep } from '../data/shop-guide';
import { ORDER_CURRENCY_QUERY } from '../services/clientMoneyService';
import { copyText } from './CopyEmailButton';

const BOX = 'my-4 rounded-xl border border-border bg-surface-card-muted px-4 py-4';

/** The text for the shop's developer or AI programming agent. It can be read and selected too, when the browser refuses to copy. */
function ApiPrompt({ isArabic }: { isArabic: boolean }): ReactElement {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const text = shopApiPrompt(isArabic ? 'Arabic' : 'English');
  const copy = () => copyText(text).then(() => setState('copied'), () => setState('failed'));
  return (
    <div className={BOX}>
      {/* The height cuts a line in half, so it is clear that there is more. */}
      <pre tabIndex={0} dir="ltr" lang="en" className="m-0 max-h-[122px] overflow-y-auto sm:max-h-[200px] whitespace-pre-wrap break-words pe-3 text-start font-sans text-sm leading-5 text-text-body sm:text-base sm:leading-6">
        {text}
      </pre>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button variant="secondary" size="sm" onClick={() => void copy()}>{isArabic ? 'نسخ النص' : 'Copy the text'}</Button>
        <span role="status" className="text-sm text-text-body">
          {state === 'copied' && (isArabic ? 'تم النسخ. أعطه الآن للمبرمج أو لوكيل البرمجة.' : 'Copied. Now give it to your developer or programming agent.')}
          {state === 'failed' && (isArabic ? 'لم يتم النسخ. حدّد النص وانسخه بنفسك.' : 'Not copied. Select the text and copy it yourself.')}
        </span>
      </div>
    </div>
  );
}

/** What the shop meets on its own screen or in its own file. */
function Sample({ step, isArabic }: { step: GuideStep['key']; isArabic: boolean }): ReactElement | null {
  if (step === 'api') return <ApiPrompt isArabic={isArabic} />;
  if (step === 'general')
    return (
      <div aria-hidden="true" className={`${BOX} flex items-center justify-center gap-4 text-center`}>
        <span>
          <span className="block text-sm text-text-muted">{isArabic ? 'قديمة' : 'Old'}</span>
          <span className="tabular-nums">150,000</span>
        </span>
        <span>=</span>
        <span>
          <span className="block text-sm text-text-muted">{isArabic ? 'جديدة' : 'New'}</span>
          <strong dir="ltr" className="tabular-nums text-text-strong">1,500 SYP</strong>
        </span>
      </div>
    );
  return (
    <div aria-hidden="true" className={BOX}>
      {step === 'excel' ? (
        <span className="mx-auto block w-64 overflow-hidden rounded border border-border text-center text-sm">
          <span className="block bg-brand-800 px-2 py-1.5 font-semibold leading-5 text-white">
            <span dir="ltr" className="block">Unit Price (SYP)</span>
            <span dir="rtl" className="block">سعر القطعة بالليرة السورية الجديدة</span>
          </span>
          <span className="block bg-surface-panel py-1.5 tabular-nums text-text-strong">1,500</span>
        </span>
      ) : (
        <span className="mx-auto block w-56 text-start">
          <span className="mb-1 block text-sm font-medium text-text-body">{isArabic ? 'السعر (SYP)' : 'Price (SYP)'}</span>
          <span className="block rounded-lg border border-border-strong bg-surface-panel px-3 py-2 tabular-nums text-text-strong">1500</span>
        </span>
      )}
    </div>
  );
}

interface Props {
  user: { whatsNewSeen?: string | null } | null;
  isArabic: boolean;
  onSeen: (id: string) => Promise<unknown>;
}

/** D-190: shown once to every user of a shop; closing it is saved on the account (data/shop-guide.ts). */
export function ShopGuideModal({ user, isArabic, onSeen }: Props): ReactElement | null {
  const [closed, setClosed] = useState(false);
  const [index, setIndex] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const { data: currency } = useQuery({ ...ORDER_CURRENCY_QUERY, enabled: !closed && notSeenYet(user) });

  useEffect(() => {
    if (moved.current) heading.current?.focus();
  }, [index]);

  if (closed || !shouldShowShopGuide(user, currency)) return null;

  const lang = isArabic ? 'ar' : 'en';
  const step = SHOP_GUIDE_STEPS[index];
  const last = index === SHOP_GUIDE_STEPS.length - 1;
  const List = step.ordered ? 'ol' : 'ul';
  const go = (to: number) => {
    moved.current = true;
    setIndex(to);
  };
  const close = () => {
    setClosed(true);
    // Not saved (offline, server restarting): it is simply shown once more next time.
    void onSeen(SHOP_GUIDE.id).catch(() => undefined);
  };

  return (
    <Modal
      open
      onClose={close}
      dismissOnOverlay={false}
      widthClass="max-w-lg"
      title={isArabic ? 'الجديد في حسابك' : "What's new in your account"}
      description={<span className="text-sm">{isArabic ? `${index + 1} من ${SHOP_GUIDE_STEPS.length}` : `Page ${index + 1} of ${SHOP_GUIDE_STEPS.length}`}</span>}
      footer={
        <>
          {index > 0 && (
            <Button variant="secondary" onClick={() => go(index - 1)}>
              {isArabic ? 'السابق' : 'Back'}
            </Button>
          )}
          <Button onClick={last ? close : () => go(index + 1)}>
            {last ? (isArabic ? 'فهمت' : 'Got it') : isArabic ? 'التالي' : 'Next'}
          </Button>
        </>
      }
    >
      {/* `text-base` is the normal text of the pages; the windows are one size smaller, too small for something to read. */}
      <div className="text-base">
      <h3 ref={heading} tabIndex={-1} className="m-0 text-lg font-semibold leading-7 text-text-strong outline-none focus-visible:!shadow-none focus-visible:!outline-none">
        {step.title[lang]}
      </h3>
      <p className="mb-0 mt-1 leading-6">{step.lead[lang]}</p>
      <Sample step={step.key} isArabic={isArabic} />
      <List className={`m-0 space-y-2 leading-6 ${step.ordered ? 'list-decimal ps-5' : 'list-disc ps-5'}`}>
        {step.points.map((point) => (
          <li key={point.en}>{point[lang]}</li>
        ))}
      </List>
      </div>
    </Modal>
  );
}

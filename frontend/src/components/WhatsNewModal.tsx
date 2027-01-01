import { Modal } from '@ds';
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

import { AuthApi } from '../api/auth';
import { WHATS_NEW, shouldShowWhatsNew, type WhatsNewNote } from '../data/whats-new';
import { canAccessPath } from '../lib/rbac';
import { Button } from './Button';

/** The bottom of the printed label: its COD cell folds away and "prepaid" takes the whole row. */
function PrepaidLabelArt() {
  return (
    <div className="wn-label" dir="rtl">
      <div className="wn-to">
        <b>المستلم (TO)</b>
        <span>ليلى الأحمد</span>
        <small>دمشق، المزة</small>
      </div>
      <div className="wn-pay">
        <div className="wn-cod">
          <b>التحصيل (COD)</b>
          <span dir="ltr">USD 45</span>
        </div>
        <div className="wn-method">
          <b>طريقة الدفع</b>
          <span className="wn-new">مدفوع مسبقاً</span>
          <span className="wn-old">COD</span>
        </div>
      </div>
    </div>
  );
}

/** The picture of a note, by its id. A note without one shows only its text. */
const ART: Record<string, () => ReactNode> = { '2026-12-26-prepaid': PrepaidLabelArt };

interface Props {
  user: { id: string; role: string; whatsNewSeen?: string | null } | null;
  isArabic: boolean;
  note?: WhatsNewNote | null;
  now?: Date;
}

/** Shown once per note to every account; closing it is saved on the account (data/whats-new.ts). */
export function WhatsNewModal({ user, isArabic, note = WHATS_NEW, now }: Props) {
  const navigate = useNavigate();
  const [closed, setClosed] = useState(false);
  if (closed || !note || !shouldShowWhatsNew(note, user, now ?? new Date())) return null;

  const lang = isArabic ? 'ar' : 'en';
  const Art = ART[note.id];
  const close = () => {
    setClosed(true);
    // Not saved (offline, server restarting): it is simply shown once more next time.
    void AuthApi.markWhatsNewSeen(note.id).catch(() => undefined);
  };

  return (
    <Modal
      open
      onClose={close}
      dismissOnOverlay={false}
      widthClass="max-w-md"
      title={isArabic ? 'الجديد في النظام' : "What's new"}
      description={
        <span className="text-sm">
          {new Intl.DateTimeFormat(isArabic ? 'ar-SY-u-nu-latn' : 'en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(note.date))}
        </span>
      }
      footer={
        <>
          {note.action && canAccessPath(user?.role, note.action.to) && (
            <Button
              variant="secondary"
              onClick={() => {
                close();
                navigate(note.action!.to);
              }}
            >
              {note.action.label[lang]}
            </Button>
          )}
          <Button onClick={close}>{isArabic ? 'فهمت' : 'Got it'}</Button>
        </>
      }
    >
      {Art && (
        <div className="wn-stage" aria-hidden="true">
          <Art />
        </div>
      )}
      {/* `text-base` is the normal text of the pages; the windows are one size smaller, too small for something to read. */}
      <div className="text-base">
      <h3 className="m-0 text-lg font-semibold leading-7 text-text-strong">{note.title[lang]}</h3>
      <p className="mb-0 mt-1 leading-6">{note.text[lang]}</p>
      <ul className="m-0 mt-4 list-none p-0">
        {note.more.map((item) => (
          <li key={item.title.en} className="border-t border-border py-3 leading-6 last:pb-0">
            <strong className="block font-semibold text-text-strong">{item.title[lang]}</strong>
            {item.text[lang]}
          </li>
        ))}
      </ul>
      </div>
    </Modal>
  );
}

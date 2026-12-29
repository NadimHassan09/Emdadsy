import { BadRequestException } from '@nestjs/common';

import { parseOrderCurrency, type OrderCurrency } from '../../../common/money/order-currency';

/**
 * M2-04 — only files made from our online-orders template are imported.
 * Every template we hand out carries the same fixed stamp and the layout version in a
 * very hidden sheet (Excel's Unhide menu does not list it). No secret and no record of
 * downloads: the server only reads the stamp back.
 * Bump the version whenever the column layout changes, so old files are told to download again.
 */
export const OMS_TEMPLATE_STAMP = 'EMDAD-OMS-IMPORT-TEMPLATE';
/** The dollar template: its layout is the one from before D-166, so files a shop already has stay good. */
export const OMS_TEMPLATE_VERSION = 1;
/** D-166: a template that says its currency. Code from before it refuses this version, so lira is never read as dollars. */
export const OMS_CURRENCY_TEMPLATE_VERSION = 2;
export const OMS_TEMPLATE_STAMP_SHEET = '_emdad';
/** What the trader sees in their Downloads folder: no version number. */
export const OMS_TEMPLATE_FILENAME = 'EMDAD-online-orders-template.xlsx';

export const IMPORT_TEMPLATE_REQUIRED = 'IMPORT_TEMPLATE_REQUIRED';
export const IMPORT_TEMPLATE_OUTDATED = 'IMPORT_TEMPLATE_OUTDATED';
export const IMPORT_TEMPLATE_CURRENCY = 'IMPORT_TEMPLATE_CURRENCY';

export function templateRequiredError(): BadRequestException {
  return new BadRequestException({
    code: IMPORT_TEMPLATE_REQUIRED,
    message:
      'This file was not made from the EMDAD online-orders template. Download the template, fill in your orders and upload it as it is.',
  });
}

export function templateOutdatedError(): BadRequestException {
  return new BadRequestException({
    code: IMPORT_TEMPLATE_OUTDATED,
    message:
      'This is an older version of the EMDAD template. Download the latest template and copy your orders into it.',
  });
}

/** The prices of this file are in another currency than the orders of now. Never converted, never guessed. */
export function templateCurrencyError(): BadRequestException {
  return new BadRequestException({
    code: IMPORT_TEMPLATE_CURRENCY,
    message:
      'The prices in this file are in another currency than new orders. Download the new template and type the prices again. / أسعار هذا الملف بعملة غير عملة الطلبات الجديدة. نزّل القالب الجديد واكتب الأسعار من جديد.',
  });
}

/** Reads the stamp sheet's `key | value` rows. */
export function readTemplateStamp(sheet: Record<string, { v?: unknown }> | undefined): {
  stamp: string;
  version: number;
  currency: unknown;
} | null {
  if (!sheet) return null;
  const values: Record<string, unknown> = {};
  for (let r = 1; r <= 10; r++) {
    const key = sheet[`A${r}`]?.v;
    if (typeof key === 'string') values[key.trim().toLowerCase()] = sheet[`B${r}`]?.v;
  }
  const stamp = typeof values.stamp === 'string' ? values.stamp.trim() : '';
  const version = Number(values.version);
  return { stamp, version: Number.isFinite(version) ? version : NaN, currency: values.currency };
}

/**
 * The currency of a file made from our template; otherwise the error the upload window understands. A file from
 * before D-166 is in dollars. A stamp that says anything else than we write was changed by hand.
 */
export function templateCurrency(stamp: { stamp: string; version: number; currency?: unknown } | null): OrderCurrency {
  if (!stamp || stamp.stamp !== OMS_TEMPLATE_STAMP) throw templateRequiredError();
  const said = stamp.currency === undefined || stamp.currency === '' ? undefined : parseOrderCurrency(stamp.currency);
  if (stamp.version === OMS_TEMPLATE_VERSION && (said === undefined || said === 'USD')) return 'USD';
  if (stamp.version === OMS_CURRENCY_TEMPLATE_VERSION && said) return said;
  const known = [OMS_TEMPLATE_VERSION, OMS_CURRENCY_TEMPLATE_VERSION].includes(stamp.version);
  throw known ? templateRequiredError() : templateOutdatedError();
}

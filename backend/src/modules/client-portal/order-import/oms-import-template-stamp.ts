import { BadRequestException } from '@nestjs/common';

/**
 * M2-04 — only files made from our online-orders template are imported.
 * Every template we hand out carries the same fixed stamp and the layout version in a
 * very hidden sheet (Excel's Unhide menu does not list it). No secret and no record of
 * downloads: the server only reads the stamp back.
 * Bump the version whenever the column layout changes, so old files are told to download again.
 */
export const OMS_TEMPLATE_STAMP = 'EMDAD-OMS-IMPORT-TEMPLATE';
export const OMS_TEMPLATE_VERSION = 1;
export const OMS_TEMPLATE_STAMP_SHEET = '_emdad';
/** What the trader sees in their Downloads folder: no version number. */
export const OMS_TEMPLATE_FILENAME = 'EMDAD-online-orders-template.xlsx';

export const IMPORT_TEMPLATE_REQUIRED = 'IMPORT_TEMPLATE_REQUIRED';
export const IMPORT_TEMPLATE_OUTDATED = 'IMPORT_TEMPLATE_OUTDATED';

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

/** Reads the stamp sheet's `key | value` rows. */
export function readTemplateStamp(sheet: Record<string, { v?: unknown }> | undefined): {
  stamp: string;
  version: number;
} | null {
  if (!sheet) return null;
  const values: Record<string, unknown> = {};
  for (let r = 1; r <= 10; r++) {
    const key = sheet[`A${r}`]?.v;
    if (typeof key === 'string') values[key.trim().toLowerCase()] = sheet[`B${r}`]?.v;
  }
  const stamp = typeof values.stamp === 'string' ? values.stamp.trim() : '';
  const version = Number(values.version);
  return { stamp, version: Number.isFinite(version) ? version : NaN };
}

/** Throws the error the upload window understands, or returns when the file is our current template. */
export function assertCurrentTemplate(stamp: { stamp: string; version: number } | null): void {
  if (!stamp || stamp.stamp !== OMS_TEMPLATE_STAMP) throw templateRequiredError();
  if (stamp.version !== OMS_TEMPLATE_VERSION) throw templateOutdatedError();
}

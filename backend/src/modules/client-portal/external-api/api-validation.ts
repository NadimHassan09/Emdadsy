import { BadRequestException } from '@nestjs/common';

export function throwApiValidation(
  message: string,
  fields?: Record<string, string>,
): never {
  throw new BadRequestException({
    code: 'VALIDATION_ERROR',
    message,
    fields: fields ?? {},
  });
}

/** The `fields` map of a VALIDATION_ERROR BadRequestException, or null for any other error. */
export function apiFieldsOf(err: unknown): Record<string, string> | null {
  if (!(err instanceof BadRequestException)) return null;
  const res = err.getResponse() as { code?: unknown; fields?: unknown };
  if (res?.code !== 'VALIDATION_ERROR' || !res.fields || typeof res.fields !== 'object') return null;
  return res.fields as Record<string, string>;
}

type ProblemKind = 'invalid' | 'missing' | 'address';

/**
 * D-147: every problem of one API order, refused together. The error shape stays
 * `{ code: 'VALIDATION_ERROR', message, fields }`; the message keeps its old headline
 * ("Order payload is invalid." / "Order payload is incomplete." / "Delivery address is invalid.")
 * and then lists each field and what to change, so a client that only logs `message` still sees why.
 */
export class ApiOrderProblems {
  private readonly fields: Record<string, string> = {};
  private readonly kinds = new Set<ProblemKind>();

  invalid(field: string, message: string): void {
    this.add('invalid', field, message);
  }

  missing(field: string, message: string): void {
    this.add('missing', field, message);
  }

  address(field: string, message: string): void {
    this.add('address', field, message);
  }

  get count(): number {
    return Object.keys(this.fields).length;
  }

  throwIfAny(): void {
    if (!this.count) return;
    const headline = this.kinds.has('invalid')
      ? 'Order payload is invalid.'
      : this.kinds.has('missing')
        ? 'Order payload is incomplete.'
        : 'Delivery address is invalid.';
    const list = Object.entries(this.fields)
      .map(([field, message]) => `${field}: ${message}`)
      .join(' | ');
    const summary = this.count === 1 ? '1 problem' : `${this.count} problems`;
    throwApiValidation(`${headline} ${summary}: ${list}`, { ...this.fields });
  }

  private add(kind: ProblemKind, field: string, message: string): void {
    this.kinds.add(kind);
    this.fields[field] = this.fields[field] ? `${this.fields[field]} ${message}` : message;
  }
}

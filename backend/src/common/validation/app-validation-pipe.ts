import {
  BadRequestException,
  ValidationPipe,
  type ValidationError,
  type ValidationPipeOptions,
} from '@nestjs/common';

/** The global body/query validation options (main.ts). */
export const APP_VALIDATION_OPTIONS: ValidationPipeOptions = {
  whitelist: true,
  transform: true,
  forbidNonWhitelisted: true,
  forbidUnknownValues: true,
  stopAtFirstError: true,
  validationError: {
    target: false,
    value: false,
  },
  transformOptions: { enableImplicitConversion: false, exposeDefaultValues: true },
};

function childPath(parent: string, property: string): string {
  if (/^\d+$/.test(property)) return `${parent}[${property}]`;
  return parent ? `${parent}.${property}` : property;
}

/** Field path (e.g. `address.governorate`, `lines[0].sku`) → its first failed rule. */
export function validationFieldMap(errors: ValidationError[], parent = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of errors) {
    const path = childPath(parent, e.property);
    const first = e.constraints ? Object.values(e.constraints)[0] : undefined;
    if (first) out[path] = first;
    if (e.children?.length) Object.assign(out, validationFieldMap(e.children, path));
  }
  return out;
}

/**
 * D-147: the stock ValidationPipe, with the same `message` list, plus a `fields` map so an API
 * client sees every bad field at once and which rule each one broke.
 */
export class AppValidationPipe extends ValidationPipe {
  constructor(options: ValidationPipeOptions = APP_VALIDATION_OPTIONS) {
    super(options);
    this.exceptionFactory = (errors: ValidationError[]) =>
      new BadRequestException({
        message: this.flattenValidationErrors(errors),
        error: 'Bad Request',
        statusCode: 400,
        fields: validationFieldMap(errors),
      });
  }
}

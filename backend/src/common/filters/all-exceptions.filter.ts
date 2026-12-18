import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Response } from 'express';

import { DomainException, OverReceiveException } from '../errors/domain-exceptions';
import { apiRefusalLogRecord, maskRefusalText } from './api-refusal-log';

interface ErrorPayload {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
    fields?: Record<string, string>;
  };
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<{
      method?: string;
      url?: string;
      originalUrl?: string;
      headers?: Record<string, string | undefined>;
      user?: { companyId?: string | null } | null;
      apiCredential?: { id?: string; companyId?: string } | null;
      body?: unknown;
    }>();
    const tracedRequestId =
      typeof res?.locals?.requestId === 'string' ? (res.locals.requestId as string) : undefined;
    const isClientApi = (req?.originalUrl ?? req?.url ?? '').startsWith('/api/v1/');
    // D-148: client API errors always carry the request id the logs use, so a client can quote it.
    const requestId =
      req?.headers?.['x-request-id'] ??
      req?.headers?.['x-correlation-id'] ??
      (isClientApi ? tracedRequestId : undefined);
    const env = process.env.NODE_ENV ?? 'development';
    const isProd = env === 'production';

    const { status, body } = this.toResponse(exception, isProd, requestId);

    if (status >= 500) {
      const err = exception instanceof Error ? exception : new Error(String(exception));
      const prefix = `[${req?.method ?? 'HTTP'} ${req?.url ?? 'unknown'}]`;
      if (isProd) {
        this.logger.error(`${prefix} ${err.name}: ${this.redact(err.message)}`);
      } else {
        this.logger.error(`${prefix} ${err.stack ?? err.message}`);
      }
    } else {
      this.logger.warn(
        `[${req?.method ?? 'HTTP'} ${req?.url ?? 'unknown'}] ${status} ${body.error.code}: ${this.redact(isClientApi ? maskRefusalText(body.error.message) : body.error.message)}`,
      );
      // D-148: a refused client API call says why in the logs (no personal data, no secrets).
      const refusal = req ? apiRefusalLogRecord(req, status, body, tracedRequestId ?? requestId ?? null) : null;
      if (refusal) this.logger.warn(JSON.stringify(refusal));
    }

    res.status(status).json(body);
  }

  private toResponse(
    exception: unknown,
    isProd: boolean,
    requestId?: string,
  ): { status: number; body: ErrorPayload } {
    if (exception instanceof DomainException) {
      const code = exception.code;
      return {
        status: exception.getStatus(),
        body: {
          success: false,
          error: {
            code,
            message: this.sanitizeMessage(this.extractMessage(exception), isProd, exception.getStatus()),
            ...(isProd ? {} : { details: this.sanitizeDetails(exception.details) }),
            ...(requestId ? { requestId } : {}),
          },
        },
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const response = exception.getResponse();
      let message = exception.message;
      let details: unknown;
      let customCode: string | undefined;
      let fields: Record<string, string> | undefined;
      if (typeof response === 'string') {
        message = response;
      } else if (response && typeof response === 'object') {
        const r = response as Record<string, unknown>;
        message = (r.message as string) ?? message;
        details = r.message ?? r.error ?? response;
        if (typeof r.code === 'string' && r.code.trim()) {
          customCode = r.code.trim();
        }
        if (r.fields && typeof r.fields === 'object' && !Array.isArray(r.fields)) {
          fields = r.fields as Record<string, string>;
        }
      }
      if (!customCode && Array.isArray(message)) {
        customCode = 'VALIDATION_ERROR';
      }
      return {
        status,
        body: {
          success: false,
          error: {
            code: customCode ?? this.codeFromStatus(status),
            message: this.sanitizeMessage(
              Array.isArray(message) ? message.join('; ') : message,
              isProd,
              status,
            ),
            ...(fields ? { fields } : {}),
            ...(isProd ? {} : { details: this.sanitizeDetails(details) }),
            ...(requestId ? { requestId } : {}),
          },
        },
      };
    }

    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      return this.fromPrismaKnown(exception, isProd, requestId);
    }

    if (exception instanceof Prisma.PrismaClientValidationError) {
      return {
        status: HttpStatus.BAD_REQUEST,
        body: {
          success: false,
          error: {
            code: 'PRISMA_VALIDATION',
            message: 'The request contains an invalid or missing value.',
            ...(requestId ? { requestId } : {}),
          },
        },
      };
    }

    if (this.isPgError(exception)) {
      return this.fromPgError(exception, isProd, requestId);
    }

    const parserErr = this.asBodyParserError(exception);
    if (parserErr) {
      return {
        status: parserErr.status,
        body: {
          success: false,
          error: {
            code: parserErr.code,
            message: parserErr.message,
            ...(requestId ? { requestId } : {}),
          },
        },
      };
    }

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      body: {
        success: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: this.sanitizeMessage(
            exception instanceof Error ? exception.message : 'Unknown error',
            isProd,
            HttpStatus.INTERNAL_SERVER_ERROR,
          ),
          ...(requestId ? { requestId } : {}),
        },
      },
    };
  }

  private fromPrismaKnown(
    err: Prisma.PrismaClientKnownRequestError,
    isProd: boolean,
    requestId?: string,
  ): { status: number; body: ErrorPayload } {
    switch (err.code) {
      case 'P2002': {
        const target = (err.meta?.target as string[] | string) ?? 'unique constraint';
        return {
          status: HttpStatus.CONFLICT,
          body: {
            success: false,
            error: {
              code: 'UNIQUE_VIOLATION',
              message: this.sanitizeMessage(
                `Duplicate value for ${Array.isArray(target) ? target.join(', ') : target}.`,
                isProd,
                HttpStatus.CONFLICT,
              ),
              ...(requestId ? { requestId } : {}),
            },
          },
        };
      }
      case 'P2025':
        return {
          status: HttpStatus.NOT_FOUND,
          body: {
            success: false,
            error: {
              code: 'NOT_FOUND',
              message: 'Resource not found.',
              ...(requestId ? { requestId } : {}),
            },
          },
        };
      case 'P2003':
        return {
          status: HttpStatus.BAD_REQUEST,
          body: {
            success: false,
            error: {
              code: 'FOREIGN_KEY_VIOLATION',
              message: 'The referenced record does not exist.',
              ...(requestId ? { requestId } : {}),
            },
          },
        };
      default:
        return {
          status: HttpStatus.BAD_REQUEST,
          body: {
            success: false,
            error: {
              code: 'PRISMA_ERROR_' + err.code,
              message: 'The request could not be processed.',
              ...(requestId ? { requestId } : {}),
            },
          },
        };
    }
  }

  /**
   * Bubble specific Postgres errors raised by the schema's triggers/checks
   * (improved_schema.sql) into typed domain errors.
   */
  private fromPgError(
    err: PgErrorLike,
    isProd: boolean,
    requestId?: string,
  ): { status: number; body: ErrorPayload } {
    const message = err.message ?? '';

    if (message.includes('exceeds 110%') || message.includes('expected_quantity')) {
      const dom = new OverReceiveException(message);
      return {
        status: dom.getStatus(),
        body: {
          success: false,
          error: {
            code: 'QUANTITY_EXCEEDS_LIMIT',
            message: this.sanitizeMessage(message, isProd, dom.getStatus()),
            ...(requestId ? { requestId } : {}),
          },
        },
      };
    }

    if (message.includes('inventory_ledger duplicate')) {
      return {
        status: HttpStatus.CONFLICT,
        body: {
          success: false,
          error: {
            code: 'IDEMPOTENT_REPLAY',
            message: this.sanitizeMessage(message, isProd, HttpStatus.CONFLICT),
            ...(requestId ? { requestId } : {}),
          },
        },
      };
    }

    if (
      message.includes('chk_qty_non_negative') ||
      message.includes('chk_reserved_lte_on_hand') ||
      message.includes('chk_reserved_non_negative')
    ) {
      return {
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        body: {
          success: false,
          error: {
            code: 'INSUFFICIENT_STOCK',
            message: this.sanitizeMessage(message, isProd, HttpStatus.UNPROCESSABLE_ENTITY),
            ...(requestId ? { requestId } : {}),
          },
        },
      };
    }

    return {
      status: HttpStatus.BAD_REQUEST,
      body: {
        success: false,
        error: {
          code: 'DB_CONSTRAINT_VIOLATION',
          message: this.sanitizeMessage(message || String(err), isProd, HttpStatus.BAD_REQUEST),
          ...(requestId ? { requestId } : {}),
        },
      },
    };
  }

  private sanitizeMessage(message: string, isProd: boolean, status: number): string {
    const clean = this.redact(message);
    if (!isProd) return clean;
    // 503 is an intentional operational signal (missing config / dependency down).
    if (status === HttpStatus.SERVICE_UNAVAILABLE) return clean;
    if (status >= 500) return 'Internal server error.';
    return clean;
  }

  private sanitizeDetails(details: unknown): unknown {
    if (details === null || details === undefined) return undefined;
    const text = typeof details === 'string' ? details : JSON.stringify(details);
    return this.redact(text).slice(0, 1000);
  }

  private redact(input: string): string {
    return input
      .replace(/(password|token|secret|authorization|api[_-]?secret|api[_-]?key)\s*[:=]\s*([^\s,;]+)/gi, '$1=[REDACTED]')
      .replace(/bearer\s+[a-z0-9\-._~+/]+=*/gi, 'bearer [REDACTED]');
  }

  /**
   * Errors raised by express body-parser / raw-body (they are plain Errors with a 4xx `status`,
   * not HttpExceptions) must be client errors, never 500.
   */
  private asBodyParserError(exception: unknown): { status: number; code: string; message: string } | null {
    if (typeof exception !== 'object' || exception === null) return null;
    const e = exception as { status?: unknown; statusCode?: unknown; type?: unknown; message?: unknown };
    const type = typeof e.type === 'string' ? e.type : '';
    const rawStatus = typeof e.status === 'number' ? e.status : typeof e.statusCode === 'number' ? e.statusCode : undefined;
    // 10 000-deep JSON blows the parser/validator stack: a hostile body, not a server fault
    if (exception instanceof RangeError && /Maximum call stack/i.test(String(e.message ?? ''))) {
      return { status: HttpStatus.BAD_REQUEST, code: 'BAD_REQUEST', message: 'Request body is nested too deeply.' };
    }
    if (type === 'entity.too.large' || rawStatus === 413) {
      return { status: HttpStatus.PAYLOAD_TOO_LARGE, code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large.' };
    }
    if (type === 'entity.parse.failed' || (e instanceof SyntaxError && rawStatus === 400)) {
      return { status: HttpStatus.BAD_REQUEST, code: 'BAD_REQUEST', message: 'Malformed request body.' };
    }
    if (type.startsWith('encoding.') || type.startsWith('charset.') || type === 'request.aborted' || type === 'request.size.invalid' || type === 'stream.encoding.set' || type === 'parameters.too.many') {
      return { status: HttpStatus.BAD_REQUEST, code: 'BAD_REQUEST', message: 'Invalid request body.' };
    }
    if (type !== '' && rawStatus !== undefined && rawStatus >= 400 && rawStatus < 500) {
      return { status: rawStatus, code: this.codeFromStatus(rawStatus), message: 'Invalid request.' };
    }
    return null;
  }

  private isPgError(value: unknown): value is PgErrorLike {
    return (
      typeof value === 'object' &&
      value !== null &&
      typeof (value as PgErrorLike).code === 'string' &&
      /^\d{5}$/.test((value as PgErrorLike).code as string) &&
      typeof (value as PgErrorLike).message === 'string'
    );
  }

  private extractMessage(err: HttpException): string {
    const r = err.getResponse();
    if (typeof r === 'string') return r;
    if (r && typeof r === 'object') {
      const msg = (r as Record<string, unknown>).message;
      if (typeof msg === 'string') return msg;
      if (Array.isArray(msg)) return msg.join('; ');
    }
    return err.message;
  }

  private codeFromStatus(status: number): string {
    switch (status) {
      case 400:
        return 'BAD_REQUEST';
      case 401:
        return 'UNAUTHORIZED';
      case 403:
        return 'FORBIDDEN';
      case 404:
        return 'NOT_FOUND';
      case 409:
        return 'CONFLICT';
      case 422:
        return 'UNPROCESSABLE_ENTITY';
      case 413:
        return 'PAYLOAD_TOO_LARGE';
      case 429:
        return 'TOO_MANY_REQUESTS';
      default:
        return 'ERROR';
    }
  }
}

interface PgErrorLike {
  code?: string;
  message?: string;
  detail?: string;
}

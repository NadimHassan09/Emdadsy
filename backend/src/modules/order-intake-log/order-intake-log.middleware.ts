import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

import {
  ANONYMOUS_BODY_MAX_CHARS,
  FILE_MAX_BYTES,
  RAW_BODY_MAX_CHARS,
  RESPONSE_BODY_MAX_CHARS,
  capText,
  clientIpFrom,
  dbText,
  intakeChannelFor,
  intakeOrderFacts,
  intakeOutcome,
  jsonSafe,
  keptHeaders,
  parseJsonOrNull,
  sha256,
  toNumberOrNull,
} from './order-intake-record';

/** Minimal writer so the middleware can be tested without a database. */
export interface OrderIntakeLogWriter {
  orderIntakeLog: { create(args: { data: Record<string, unknown> }): Promise<unknown> };
}

type IntakeLocals = {
  requestId?: string;
  /** Set by the controllers: the input after validation and conversion (what the system processed). */
  intakeProcessed?: unknown;
  /** Set by the early error handler in main.ts when the body could not be read or parsed. */
  bodyParserError?: { type: string; message: string; expected?: number; received?: number };
};

type IntakeRequest = Request & {
  rawBody?: Buffer;
  file?: { buffer?: Buffer; originalname?: string; mimetype?: string; size?: number };
  user?: { id?: string; role?: string; companyId?: string | null } | null;
  apiCredential?: { id?: string; companyId?: string } | null;
};

/** Lets a controller record the validated input next to the raw one. */
export function markIntakeProcessed(res: Response | undefined, processed: unknown): void {
  if (res?.locals) (res.locals as IntakeLocals).intakeProcessed = processed;
}

/**
 * D-149: records every POST that creates OMS orders. Installed before the body parsers so it also sees
 * requests whose body could not be read (cut short, malformed JSON, too large). Writes one row when the
 * connection closes, after the answer; a failed write is logged and never affects the request.
 */
export function orderIntakeLogMiddleware(db: OrderIntakeLogWriter, logger = new Logger('OrderIntakeLog')) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const channel = intakeChannelFor(req.method, req.originalUrl ?? req.url);
    if (!channel) {
      next();
      return;
    }
    const receivedAt = new Date();
    const started = process.hrtime.bigint();
    let requestAborted = false;
    req.on('aborted', () => {
      requestAborted = true;
    });

    // Keep the answer exactly as it was sent.
    let responseText: string | null = null;
    const originalSend = res.send.bind(res);
    res.send = ((body?: unknown) => {
      if (responseText === null && body !== undefined) {
        responseText = Buffer.isBuffer(body) ? body.toString('utf8') : typeof body === 'string' ? body : JSON.stringify(body);
      }
      return originalSend(body as never);
    }) as Response['send'];

    let written = false;
    res.on('close', () => {
      if (written) return;
      written = true;
      void write().catch((err: unknown) => {
        logger.warn(
          `order intake log not written (${channel}, request ${(res.locals as IntakeLocals).requestId ?? '?'}): ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      });
    });

    const write = async () => {
      const r = req as IntakeRequest;
      const locals = res.locals as IntakeLocals;
      const finished = res.writableFinished;
      const statusCode = finished ? res.statusCode : null;
      const headers = req.headers as Record<string, string | string[] | undefined>;
      const ip = clientIpFrom(headers, req.socket?.remoteAddress ?? req.ip);

      const known = Boolean(r.user?.id || r.apiCredential?.id);
      if (!known && statusCode === 429) return; // a flood from a stranger is in the HTTP log already
      const rawText = r.rawBody ? r.rawBody.toString('utf8') : null;
      const raw = capText(rawText, known ? RAW_BODY_MAX_CHARS : ANONYMOUS_BODY_MAX_CHARS);
      const file = r.file?.buffer?.length ? r.file : null;
      const parsedFull = file ? jsonSafe(req.body) : jsonSafe(parseJsonOrNull(rawText) ?? req.body);
      const parsedBody = !known && raw.truncated ? null : parsedFull;
      const response = parseJsonOrNull(responseText);
      const resp = capText(responseText, RESPONSE_BODY_MAX_CHARS);
      const facts = intakeOrderFacts(parsedFull, response);

      const contentLength = toNumberOrNull(headers['content-length']);
      const bytesReceived = r.rawBody ? r.rawBody.length : null;
      const bpe = locals.bodyParserError ?? null;
      const lengthMismatch =
        bpe?.expected !== undefined && bpe?.received !== undefined
          ? { expected: bpe.expected, received: bpe.received }
          : contentLength !== null && bytesReceived !== null && contentLength !== bytesReceived
            ? { expected: contentLength, received: bytesReceived }
            : null;

      await db.orderIntakeLog.create({
        data: {
          receivedAt,
          durationMs: Number((process.hrtime.bigint() - started) / BigInt(1_000_000)),
          channel,
          outcome: intakeOutcome(statusCode, finished, response),
          method: req.method,
          path: (req.originalUrl ?? req.url ?? '').slice(0, 2000),
          requestId: locals.requestId?.slice(0, 100) ?? null,
          statusCode,
          companyId: r.apiCredential?.companyId ?? r.user?.companyId ?? companyIdFromBody(req.body) ?? null,
          actorId: r.user?.id ?? null,
          actorRole: r.user?.role ?? null,
          apiCredentialId: r.apiCredential?.id ?? null,
          clientIp: ip.clientIp,
          forwardedFor: ip.forwardedFor,
          proxyIp: ip.proxyIp,
          userAgent: req.get('user-agent') ?? null,
          requestHeaders: keptHeaders(headers),
          contentType: req.get('content-type') ?? null,
          contentLengthHeader: contentLength === null ? null : BigInt(contentLength),
          bytesReceived: bytesReceived === null ? null : BigInt(bytesReceived),
          contentEncoding: req.get('content-encoding') ?? null,
          rawBody: raw.text,
          rawBodyTruncated: raw.truncated,
          parsedBody: parsedBody ?? undefined,
          processedBody: locals.intakeProcessed === undefined ? undefined : (jsonSafe(locals.intakeProcessed) ?? undefined),
          fileName: file ? dbText(file.originalname ?? 'orders.xlsx') : null,
          fileMime: file?.mimetype ?? null,
          fileSize: file?.buffer ? file.buffer.length : null,
          fileSha256: file?.buffer ? sha256(file.buffer) : null,
          fileContent: file?.buffer && file.buffer.length <= FILE_MAX_BYTES ? file.buffer : null,
          errorCode: facts.errorCode,
          errorMessage: facts.errorMessage,
          errorFields: facts.errorFields ?? undefined,
          responseBody: resp.text,
          omsOrderId: facts.omsOrderId,
          orderNumber: facts.orderNumber,
          externalOrderId: facts.externalOrderId,
          recipientName: facts.recipientName,
          recipientPhone: facts.recipientPhone,
          codAmount: facts.codAmount,
          transport: {
            httpVersion: req.httpVersion,
            aborted: requestAborted,
            clientClosedBeforeResponse: !finished,
            lengthMismatch,
            bodyParserError: bpe ? { type: bpe.type, message: bpe.message } : null,
            responseTruncated: resp.truncated,
          },
        },
      });
    };

    next();
  };
}

function companyIdFromBody(body: unknown): string | null {
  const v = body && typeof body === 'object' ? (body as { companyId?: unknown }).companyId : undefined;
  return typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v.trim()) ? v.trim() : null;
}

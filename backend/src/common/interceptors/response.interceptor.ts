import { CallHandler, ExecutionContext, Injectable, NestInterceptor, StreamableFile } from '@nestjs/common';
import { Readable } from 'stream';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

export interface SuccessEnvelope<T> {
  success: true;
  data: T;
}

@Injectable()
export class ResponseInterceptor<T> implements NestInterceptor<T, SuccessEnvelope<T> | T> {
  intercept(_ctx: ExecutionContext, next: CallHandler<T>): Observable<SuccessEnvelope<T> | T> {
    return next.handle().pipe(
      map((data) => {
        // Raw CSV / binary / already-sent payloads must not be JSON-enveloped.
        // A StreamableFile (e.g. the OMS orders .xlsx export) was enveloped as JSON, so the downloaded
        // Excel file was really {"success":true,...} and Excel refused to open it (owner 2026-12-12).
        if (
          typeof data === 'string' ||
          Buffer.isBuffer(data as unknown) ||
          data instanceof StreamableFile ||
          data instanceof Readable
        ) {
          return data;
        }
        // If the controller already wrapped it, pass through as-is.
        if (data && typeof data === 'object' && 'success' in (data as object)) {
          return data;
        }
        return { success: true, data } as SuccessEnvelope<T>;
      }),
    );
  }
}

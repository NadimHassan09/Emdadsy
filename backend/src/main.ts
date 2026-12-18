import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ArgumentsHost, INestApplication } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import helmet from 'helmet';

import { AppModule } from './app.module';
import { ApplicationLifecycleService } from './common/lifecycle/application-lifecycle.service';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { APP_VALIDATION_OPTIONS, AppValidationPipe } from './common/validation/app-validation-pipe';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import { PrismaService } from './common/prisma/prisma.service';
import { orderIntakeLogMiddleware } from './modules/order-intake-log/order-intake-log.middleware';
import { RedisIoAdapter } from './common/redis/redis-io.adapter';

type JsonLike = Record<string, unknown> | unknown[];

function sanitizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item));
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  const obj = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === '__proto__' || k === 'prototype' || k === 'constructor') {
      continue;
    }
    out[k] = sanitizeValue(v);
  }
  return out;
}

function sanitizeRequestPayload(req: Request, _res: Response, next: NextFunction): void {
  if (req.body !== undefined && req.body !== null && typeof req.body === 'object') {
    req.body = sanitizeValue(req.body) as JsonLike;
  }
  next();
}

function validateStartupSafety(config: ConfigService, isProd: boolean): void {
  if (!isProd) return;

  const corsOrigins = (config.get<string>('CORS_ORIGINS') ?? '')
    .split(',')
    .map((o) => o.trim().toLowerCase())
    .filter(Boolean);
  const hasLocalhost = corsOrigins.some(
    (o) => o.includes('localhost') || o.includes('127.0.0.1'),
  );
  if (hasLocalhost) {
    throw new Error('Production startup blocked: CORS_ORIGINS must not include localhost or 127.0.0.1.');
  }
}

function installRequestTracingAndStructuredLogs(app: INestApplication): void {
  const httpLogger = new Logger('HTTP');
  app.use((req: Request, res: Response, next: NextFunction) => {
    const started = process.hrtime.bigint();
    const incomingRequestId = req.header('x-request-id') || req.header('x-correlation-id');
    // D-149: the order intake log may have set it already (it runs before the body parsers).
    const requestId = (res.locals.requestId as string | undefined) || incomingRequestId?.trim() || randomUUID();
    res.setHeader('x-request-id', requestId);
    res.locals.requestId = requestId;

    res.on('finish', () => {
      const elapsedMs = Number((process.hrtime.bigint() - started) / BigInt(1_000_000));
      const principal = req.user;
      const logRecord = {
        ts: new Date().toISOString(),
        level: 'info',
        msg: 'http_request',
        requestId,
        method: req.method,
        path: req.originalUrl ?? req.url,
        statusCode: res.statusCode,
        durationMs: elapsedMs,
        ip: req.ip,
        userAgent: req.get('user-agent') ?? null,
        actorId: principal?.id ?? null,
        actorRole: principal?.role ?? null,
      };
      httpLogger.log(JSON.stringify(logRecord));
    });

    next();
  });
}

function installPm2ClusterSignals(
  app: INestApplication,
  lifecycle: ApplicationLifecycleService,
  logger: Logger,
): void {
  if (typeof process.send === 'function') {
    process.on('message', (msg: unknown) => {
      if (msg === 'shutdown') {
        lifecycle.markShuttingDown('pm2_shutdown_message');
        void app.close().then(() => {
          logger.log('PM2 shutdown message handled — application closed.');
        });
      }
    });
  }
}

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create(AppModule, { bufferLogs: false });
  const config = app.get(ConfigService);
  const lifecycle = app.get(ApplicationLifecycleService);
  const isProd = config.get<string>('NODE_ENV') === 'production';
  validateStartupSafety(config, isProd);

  app.enableShutdownHooks();

  const redisIoAdapter = new RedisIoAdapter(app);
  await redisIoAdapter.connectToRedis();
  app.useWebSocketAdapter(redisIoAdapter);

  app.use(
    helmet({
      crossOriginEmbedderPolicy: false,
      contentSecurityPolicy: isProd ? undefined : false,
      hsts: isProd,
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );

  // D-149: before the body parsers, so a body that is cut short, malformed or too large is logged too.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (!res.locals.requestId) {
      const incoming = (req.header('x-request-id') || req.header('x-correlation-id'))?.trim();
      res.locals.requestId = incoming || randomUUID();
      res.setHeader('x-request-id', res.locals.requestId as string);
    }
    next();
  });
  app.use(orderIntakeLogMiddleware(app.get(PrismaService)));

  app.use(
    express.json({
      limit: config.get<string>('HTTP_JSON_BODY_LIMIT') ?? '1mb',
      verify: (req, _res, buf) => {
        (req as { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );
  // Sensitive JSON must not be cached by browsers/proxies (SEC-HDR-003).
  app.use((req: Request, res: Response, next: NextFunction) => {
    const path = req.path || '';
    if (
      path.startsWith('/api/auth') ||
      path.startsWith('/api/finance') ||
      path.startsWith('/api/client/auth') ||
      path.startsWith('/api/client/billing')
    ) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  app.use(
    express.urlencoded({
      limit: config.get<string>('HTTP_FORM_BODY_LIMIT') ?? '1mb',
      extended: false,
    }),
  );
  app.use(cookieParser());
  // Body-parser failures (413 too large, 400 malformed JSON) happen before Nest's router, so map
  // them to the standard error envelope here instead of letting them surface as 500.
  const earlyErrorFilter = new AllExceptionsFilter();
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (!err || res.headersSent) {
      next(err);
      return;
    }
    const bp = err as { type?: unknown; message?: unknown; expected?: unknown; received?: unknown };
    if (typeof bp.type === 'string') {
      res.locals.bodyParserError = {
        type: bp.type,
        message: typeof bp.message === 'string' ? bp.message : String(bp.message),
        expected: typeof bp.expected === 'number' ? bp.expected : undefined,
        received: typeof bp.received === 'number' ? bp.received : undefined,
      };
    }
    earlyErrorFilter.catch(err, {
      switchToHttp: () => ({ getResponse: () => res, getRequest: () => req }),
    } as unknown as ArgumentsHost);
  });
  app.use(sanitizeRequestPayload);
  installRequestTracingAndStructuredLogs(app);
  installPm2ClusterSignals(app, lifecycle, logger);

  const corsOrigins = [
    config.get<string>('CORS_ORIGINS') ?? 'http://localhost:5173',
    // Trusted external landing-page domains permitted to call the public /api/forms/submit endpoint.
    config.get<string>('LANDING_FORM_CORS_ORIGINS') ?? '',
  ]
    .join(',')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (!origin) {
        callback(null, true);
        return;
      }

      if (corsOrigins.includes(origin)) {
        callback(null, true);
        return;
      }

      if (!isProd && /^https?:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) {
        callback(null, true);
        return;
      }

      callback(new Error(`CORS origin not allowed: ${origin}`), false);
    },
    credentials: true,
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-User-Id',
      'X-Company-Id',
      'X-Sila-Signature',
      'X-Sila-Event',
      'X-Sila-Delivery',
    ],
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    optionsSuccessStatus: 204,
    maxAge: 86400,
  });

  // D-147: same options as before; validation errors also carry a `fields` map.
  app.useGlobalPipes(new AppValidationPipe(APP_VALIDATION_OPTIONS));
  app.useGlobalInterceptors(new ResponseInterceptor());
  app.useGlobalFilters(new AllExceptionsFilter());

  app.setGlobalPrefix('api');

  // Product / avatar images under storage/media → /api/client/media/...
  // (clientMediaSrc joins API base `/api/client` with `/media/...`).
  const mediaRoot = join(process.cwd(), 'storage', 'media');
  // The DB / API responses reference images as `/media/<kind>/<companyId>/<file>`
  // (toAvatarPublicUrl), so the same folder is also served under `/media` and `/api/media`.
  mkdirSync(mediaRoot, { recursive: true });
  const mediaStatic = express.static(mediaRoot, {
    // Allow Nest routes (e.g. GET /media/products/:id) when no file matches.
    fallthrough: true,
    maxAge: isProd ? '7d' : 0,
    index: false,
  });
  app.use('/api/client/media', mediaStatic);
  app.use('/api/media', mediaStatic);
  app.use('/media', mediaStatic);

  const port = parseInt(config.get<string>('PORT') ?? '3000', 10);
  await app.listen(port);

  lifecycle.markReady();

  if (typeof process.send === 'function') {
    process.send('ready');
  }

  if (isProd) {
    logger.log(
      `[wms] backend listening on port ${port} (instance=${lifecycle.instanceId()}, pid=${process.pid})`,
    );
  } else {
    logger.log(
      `[wms] backend listening on http://localhost:${port}/api (instance=${lifecycle.instanceId()})`,
    );
  }
}

bootstrap();
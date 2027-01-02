import {
  ArgumentsHost,
  CallHandler,
  Catch,
  ExceptionFilter,
  HttpException,
  ExecutionContext,
  INestApplication,
  Injectable,
  NestInterceptor,
  ValidationPipe,
} from '@nestjs/common';
import { ContextIdFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { tap } from 'rxjs';
import { httpSignals } from './cloud/telemetry';
import { ClinicContexts } from './access/clinic';
import { Problem, RuleViolation } from './appointments/domain';

import { STATUS_CODES } from 'node:http';
import { QueryFailedError } from 'typeorm';

const errors: Record<Problem, [number, string]> = {
  key_reused: [409, 'Idempotency key already used for a different request'],
  precondition: [412, 'Appointment has changed. Refresh and review it again.'],
  missing: [404, 'Record not found'],
  occupied: [409, 'Time already booked'],
  transition: [409, 'Invalid transition'],
  incomplete: [422, 'Notes required and requests must be resolved'],
  past: [422, 'Select a future time'],
  quote: [409, 'Booking terms changed. Review the current service and fee.'],
  stale: [409, 'Inconsistent stream version'],
};

const regionalMessages: Partial<Record<Problem, string>> = {
  occupied: 'This time slot is already booked',
  past: 'Choose a later appointment time',
};

function describe(error: unknown, australian: boolean): [number, string, string] {
  if (error instanceof QueryFailedError) {
    const { code, constraint = '' } = error.driverError as Error & {
      code?: string;
      constraint?: string;
    };
    if (
      (code === '23514' && ['visit_option', 'invoice_fee'].includes(constraint)) ||
      (code === '23505' &&
        ['one_per_slot', 'one_per_patient', 'reserved_opening'].includes(constraint)) ||
      (code === '23503' && constraint === 'active_visit_requires_publication')
    )
      return describe(new RuleViolation('occupied'), australian);
    return code === '23505'
      ? [409, 'duplicate', 'Record already exists']
      : [500, 'storage_error', 'Unable to save or retrieve data'];
  }
  if (error instanceof RuleViolation) {
    const [status, message] = errors[error.code];
    return [status, error.code, (australian && regionalMessages[error.code]) || message];
  }
  if (error instanceof HttpException) {
    const status = error.getStatus();
    const detail = STATUS_CODES[status] ?? 'Request failed';
    // Keep only public markers. Never echo validation input, SQL or provider errors.
    const code = ['circuit_open', 'timeline_unavailable'].includes(error.message)
      ? error.message
      : detail.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    return [status, code, detail];
  }
  return [500, 'internal_error', 'Internal Server Error'];
}

@Catch()
class Problems implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp(),
      res = http.getResponse<Response>();
    if (res.headersSent) {
      res.end();
      return;
    }
    const australian = http.getRequest<Request>().acceptsLanguages('en', 'en-AU') === 'en-AU';
    const [status, code, detail] = describe(error, australian);
    const requestId = res.getHeader('X-Request-Id');
    res
      .status(status)
      .set('Content-Language', australian ? 'en-AU' : 'en')
      .type('application/problem+json')
      .json({
        type: 'urn:careflow:problem:' + code,
        title: STATUS_CODES[status] ?? 'Request failed',
        status,
        detail,
        code,
        requestId,
        instance: 'urn:uuid:' + requestId,
        retryable: [429, 502, 503, 504].includes(status),
        statusCode: status,
        message: detail,
      });
  }
}

@Injectable()
class Timing implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const start = performance.now();
    const res = context.switchToHttp().getResponse<Response>();
    return next
      .handle()
      .pipe(
        tap(() =>
          res.set('Server-Timing', 'handler;dur=' + (performance.now() - start).toFixed(1)),
        ),
      );
  }
}

export function configureHttp(app: INestApplication, secure: boolean) {
  ContextIdFactory.apply(new ClinicContexts());
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.set('X-Request-Id', randomUUID()).set('Cache-Control', 'no-store');
    next();
  });
  app.use(httpSignals);
  app.useGlobalPipes(
    new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }),
  );
  app.useGlobalInterceptors(new Timing());
  app.useGlobalFilters(new Problems());
  const builder = new DocumentBuilder()
    .setTitle('CareFlow | training API')
    .setVersion('1')
    .addGlobalParameters({
      in: 'header',
      name: 'x-clinic',
      required: false,
      schema: { type: 'string', enum: ['north', 'south'], default: 'north' },
    });
  if (secure)
    builder
      .addGlobalParameters({
        in: 'header',
        name: 'x-careflow-portal',
        required: false,
        description:
          'Browser session selector. Private Dev Web binds this to the host. Omit on direct API calls to use sid.',
        schema: { type: 'string', enum: ['patient', 'clinician', 'support'] },
      })
      .addBearerAuth()
      .addCookieAuth('sid')
      .addCookieAuth(
        '__Host-careflow-support',
        { type: 'apiKey', in: 'cookie' },
        'supportCookie',
      )
      .addSecurityRequirements('bearer')
      .addSecurityRequirements('cookie');
  const doc = SwaggerModule.createDocument(app, builder.build());
  const problem = {
    'application/problem+json': { schema: { $ref: '#/components/schemas/ProblemDetails' } },
  };
  doc.components ??= {};
  doc.components.schemas ??= {};
  doc.components.schemas.ProblemDetails = {
    type: 'object',
    required: [
      'type',
      'title',
      'status',
      'detail',
      'code',
      'requestId',
      'instance',
      'retryable',
    ],
    properties: {
      type: { type: 'string' },
      title: { type: 'string' },
      status: { type: 'integer' },
      detail: { type: 'string' },
      code: { type: 'string' },
      requestId: { type: 'string' },
      instance: { type: 'string' },
      retryable: { type: 'boolean' },
      message: { type: 'string' },
      statusCode: { type: 'integer' },
    },
  };
  doc.components.responses ??= {};
  doc.components.responses.Problem = { description: 'Request failed', content: problem };
  for (const [path, item] of Object.entries(doc.paths)) {
    for (const op of [item.get, item.post, item.put, item.patch, item.delete]) {
      if (!op) continue;
      op.responses.default = { $ref: '#/components/responses/Problem' };
      for (const [code, response] of Object.entries(op.responses))
        if (response && /^[45]/.test(code) && !('$ref' in response)) response.content = problem;
    }
    if (path.startsWith('/auth/oidc/') && item.get) item.get.security = [];
    // Specialize the shared selector without adding a duplicate (name, in) pair.
    if (path.startsWith('/support/')) {
      for (const operation of [item?.get, item?.post]) {
        if (!operation?.parameters) continue;
        operation.parameters = operation.parameters.map((p) =>
          'in' in p && p.in === 'header' && p.name === 'x-careflow-portal'
            ? {
                ...p,
                required: true,
                description: 'Support session only.',
                schema: { type: 'string', enum: ['support'] },
              }
            : p,
        );
      }
    }
    if (path.startsWith('/auth/') || path === '/patients' || path === '/webhooks/stripe')
      for (const operation of [item?.post, item?.delete])
        if (operation) operation.security = [];
  }
  SwaggerModule.setup('docs', app, doc);
  return doc;
}

import {
  ArgumentsHost,
  CallHandler,
  Catch,
  ExceptionFilter,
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

import { QueryFailedError } from 'typeorm';

const errors: Record<Problem, [number, string]> = {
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

@Catch(QueryFailedError)
class SqlErrors implements ExceptionFilter {
  catch(error: QueryFailedError, host: ArgumentsHost) {
    const db = error.driverError as Error & { code?: string; constraint?: string };
    if (
      (db.code === '23514' && ['visit_option', 'invoice_fee'].includes(db.constraint ?? '')) ||
      (db.code === '23505' &&
        ['one_per_slot', 'one_per_patient'].includes(db.constraint ?? '')) ||
      (db.code === '23503' && db.constraint === 'active_visit_requires_publication')
    ) {
      return new ClinicalErrors().catch(new RuleViolation('occupied'), host);
    }
    const duplicate = db.code === '23505';
    const res = host.switchToHttp().getResponse<Response>();
    res.status(duplicate ? 409 : 500).json({
      code: duplicate ? 'duplicate' : 'storage_error',
      requestId: res.getHeader('X-Request-Id'),
    });
  }
}
@Catch(RuleViolation)
class ClinicalErrors implements ExceptionFilter {
  catch(error: RuleViolation, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const australian = request.acceptsLanguages('en', 'en-AU') === 'en-AU';
    const [status, message] = errors[error.code];
    const res = http.getResponse<Response>();
    res
      .status(status)
      .set('Content-Language', australian ? 'en-AU' : 'en')
      .json({
        code: error.code,
        message: australian ? (regionalMessages[error.code] ?? message) : message,
        requestId: res.getHeader('X-Request-Id'),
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
  app.useGlobalFilters(new ClinicalErrors(), new SqlErrors());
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
  for (const [path, item] of Object.entries(doc.paths)) {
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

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
import { ClinicContexts } from './access/clinic';
import { Problem, RuleViolation } from './appointments/domain';

import { QueryFailedError } from 'typeorm';

const errors: Record<Problem, [number, string, string]> = {
  missing: [404, 'Record not found', 'Registro no encontrado'],
  occupied: [409, 'Time already booked', 'Horario ocupado'],
  transition: [409, 'Invalid transition', 'Transición no válida'],
  incomplete: [
    422,
    'Notes required and requests must be resolved',
    'Faltan notas o solicitudes pendientes',
  ],
  past: [422, 'Select a future time', 'Elija una hora futura'],
  stale: [409, 'Inconsistent stream version', 'Versión inconsistente'],
};

@Catch(QueryFailedError)
class SqlErrors implements ExceptionFilter {
  catch(error: QueryFailedError, host: ArgumentsHost) {
    const db = error.driverError as Error & { code?: string; constraint?: string };
    if (
      db.code === '23505' &&
      ['one_per_slot', 'one_per_patient'].includes(db.constraint ?? '')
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
    const es = /^es\b/i.test(http.getRequest<Request>().header('accept-language') ?? '');
    const [status, enText, esText] = errors[error.code];
    const res = http.getResponse<Response>();
    res
      .status(status)
      .set('Content-Language', es ? 'es' : 'en')
      .json({
        code: error.code,
        message: es ? esText : enText,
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
      .addBearerAuth()
      .addCookieAuth('sid')
      .addSecurityRequirements('bearer')
      .addSecurityRequirements('cookie');
  const doc = SwaggerModule.createDocument(app, builder.build());
  for (const [path, item] of Object.entries(doc.paths))
    if (path.startsWith('/auth/') || path === '/patients')
      for (const operation of [item?.post, item?.delete])
        if (operation) operation.security = [];
  SwaggerModule.setup('docs', app, doc);
}

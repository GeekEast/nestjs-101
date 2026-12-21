import { DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccessGuard, Identity } from './access/access';
import { AuthController } from './access/auth.controller';
import { ClinicPolicy } from './access/clinic';
import { AppointmentsController } from './appointments/controller';
import { ChangeHandler, HistoryHandler } from './appointments/handlers';
import { Appointments } from './appointments/port';
import { BillingController } from './care/billing';
import { Charts, ConsultationsController } from './care/consultations';
import { DocumentsController } from './care/documents';
import { SqlAppointments } from './db/appointments';
import { databaseOptions } from './db/schema';
import { DeliveryModule, WaitingController } from './delivery/delivery.module';
import { Directory, DirectoryController, PrivacyController } from './directory';
import { SETTINGS, Settings } from './settings';
import { ProjectionModule } from './worker/projection';

@Module({ controllers: [DirectoryController], providers: [Directory], exports: [Directory] })
class DirectoryModule {}

@Module({
  controllers: [AppointmentsController],
  providers: [
    { provide: Appointments, useClass: SqlAppointments },
    ChangeHandler,
    HistoryHandler,
  ],
  exports: [Appointments],
})
class SchedulingModule {}

@Module({
  controllers: [ConsultationsController, BillingController],
  providers: [Charts, ClinicPolicy],
  exports: [Charts],
})
class CareModule {}

export const protectedLab = (config: Settings) => config.secure;

@Module({})
export class AppModule {
  static register(config: Settings): DynamicModule {
    const { secure, care, timeline, distributed } = config;
    const delivery = DeliveryModule.register({
      namespace: config.namespace,
      nats: config.nats,
      rabbit: config.rabbit,
    });
    if (timeline && !distributed) {
      delivery.imports = [MongooseModule.forRoot(config.mongo), ProjectionModule];
    }
    return {
      module: AppModule,
      imports: [
        TypeOrmModule.forRoot(databaseOptions(config.database)),
        JwtModule.register({ secret: config.jwtSecret }),
        DirectoryModule,
        CqrsModule.forRoot(),
        SchedulingModule,
        ...(care ? [CareModule] : []),
        ...(timeline ? [delivery] : []),
      ],
      controllers: [
        ...(secure ? [AuthController, PrivacyController] : []),
        ...(timeline ? [DocumentsController] : []),
        ...(distributed ? [WaitingController] : []),
      ],
      providers: [
        { provide: SETTINGS, useValue: config },
        Identity,
        { provide: APP_GUARD, useClass: AccessGuard },
      ],
    };
  }
}

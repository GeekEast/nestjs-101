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
import { DeliveryModule } from './delivery/delivery.module';
import { Directory, DirectoryController, PrivacyController } from './directory';
import { SETTINGS, Settings } from './settings';
import { CloudTimeline, CloudWaiting, DrainState, Health } from './cloud/http';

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

@Module({})
export class AppModule {
  static register(config: Settings): DynamicModule {
    const { secure, care, timeline } = config;
    const cloud = config.lab === 'cloud';
    return {
      module: AppModule,
      imports: [
        TypeOrmModule.forRoot(databaseOptions(config.database)),
        JwtModule.register({ secret: config.jwtSecret }),
        DirectoryModule,
        CqrsModule.forRoot(),
        SchedulingModule,
        ...(care ? [CareModule] : []),
        ...(timeline
          ? [
              MongooseModule.forRoot(config.mongo, { serverSelectionTimeoutMS: 1000 }),
              DeliveryModule.register({ batchSize: 25, pollMs: 500 }),
            ]
          : []),
      ],
      controllers: [
        ...(config.lab === 'cloud' ? [Health, CloudTimeline, CloudWaiting] : []),
        ...(secure ? [AuthController, PrivacyController] : []),
        ...(timeline || cloud ? [DocumentsController] : []),
      ],
      providers: [
        { provide: SETTINGS, useValue: config },
        ...(config.lab === 'cloud' ? [DrainState] : []),
        Identity,
        { provide: APP_GUARD, useClass: AccessGuard },
      ],
    };
  }
}

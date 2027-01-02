import { ClinicalFilesController } from './clinical-files/controller';
import { fileHandlers } from './clinical-files/application';
import {
  WaitlistController,
  DeskWaitlistController,
  waitlistHandlers,
} from './waitlist/controller';
import { PracticeController, practiceHandlers } from './continuity/operations';
import { careHandlers } from './continuity/application';
import { ContinuityController, ReceptionController } from './continuity/controller';
import { followUpHandlers } from './follow-ups/application';
import { FollowUpController, RecallController } from './follow-ups/controller';
import { StaffAccess } from './support/staff';
import { Workspaces } from './access/workspaces';
import { AuthorizationModule } from './access/authorization';
import { SpiceDB } from './access/projection/graph';
import { assertLabDatabase } from './access/projection/schema';
import { supportHandlers } from './support/application';
import { OidcController } from './access/oidc.controller';
import { SupportController } from './support/controller';
import { SupportDesk } from './support/desk';
import { DurableWorkflows } from './notifications/dev';
import { notificationHandlers } from './notifications/application';
import { NotificationController } from './notifications/controller';
import { DynamicModule, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AccessGuard, Identity } from './access/access';
import { MedicalRecordsModule } from './medical-records/module';
import { availabilityHandlers, Availability, AvailabilityController } from './availability';
import { AuthController } from './access/auth.controller';
import { Catalogue } from './catalogue';
import { CatalogueController } from './catalogue.controller';
import { ClinicPolicy } from './access/clinic';
import { AppointmentsController } from './appointments/controller';
import { schedulingHandlers } from './appointments/handlers';
import { Appointments } from './appointments/port';
import {
  checkoutHandlers,
  SandboxGateway,
  CheckoutService,
  CheckoutController,
} from './care/checkout';
import {
  billingHandlers,
  BillingController,
  PaymentProvider,
  SimulatedPayment,
} from './care/billing';
import { Charts, chartHandlers, ConsultationsController } from './care/consultations';
import { intakeHandlers, IntakeController, IntakeService } from './care/intake';
import {
  templateHandlers,
  PersonalTemplates,
  TemplatesController,
} from './care/personal-templates';
import { NoteWriter } from './care/note-writer';
import { roomHandlers, RoomController, ConsultationRoom } from './care/room';
import { VisitHistory, VisitHistoryController } from './care/history';
import { DocumentsController } from './care/documents';
import { SqlAppointments } from './db/appointments';
import { databaseOptions } from './db/schema';
import { DeliveryModule, TimelineController } from './delivery/delivery.module';
import { Breaker } from './delivery/breaker';
import { Directory, DirectoryController, PrivacyController } from './directory';
import { SETTINGS, Settings } from './settings';
import { VideoSessions } from './access/video-sessions';
import { LiveKitAdapter, VideoConferencePort } from './video/conference';
import { videoHandlers, VideoController, VideoVisits } from './video/video';
import { Scribe } from './video/scribe';
import {
  CloudWaiting,
  DrainState,
  Health,
  JoinWaitingListHandler,
  MatchWaitingTicketHandler,
} from './cloud/http';

@Module({ controllers: [DirectoryController], providers: [Directory], exports: [Directory] })
class DirectoryModule {}

@Module({
  controllers: [AppointmentsController],
  providers: [{ provide: Appointments, useClass: SqlAppointments }, ...schedulingHandlers],
  exports: [Appointments],
})
class SchedulingModule {}

@Module({
  controllers: [
    CatalogueController,
    ConsultationsController,
    BillingController,
    CheckoutController,
    RoomController,
    TemplatesController,
    VideoController,
    IntakeController,
    VisitHistoryController,
    NotificationController,
    SupportController,
    PracticeController,
    ClinicalFilesController,
    ContinuityController,
    ReceptionController,
    FollowUpController,
    WaitlistController,
    DeskWaitlistController,
    RecallController,
  ],
  providers: [
    Catalogue,
    CheckoutService,
    DurableWorkflows,
    SupportDesk,
    StaffAccess,
    ...supportHandlers,
    ...practiceHandlers,
    ...fileHandlers,
    ...careHandlers,
    ...followUpHandlers,
    ...waitlistHandlers,
    SimulatedPayment,
    SandboxGateway,
    IntakeService,
    Charts,
    ...chartHandlers,
    ClinicPolicy,
    ConsultationRoom,
    PersonalTemplates,
    NoteWriter,
    VideoVisits,
    Scribe,
    VideoSessions,
    ...roomHandlers,
    ...billingHandlers,
    ...notificationHandlers,
    ...intakeHandlers,
    ...templateHandlers,
    ...videoHandlers,
    ...checkoutHandlers,
    VisitHistory,
  ],
  exports: [Charts],
})
class CareModule {}

@Module({})
export class AppModule {
  static register(config: Settings, graph?: SpiceDB): DynamicModule {
    const { secure, care, timeline } = config;
    const cloud = config.lab === 'cloud';
    if (graph) {
      if (config.lab !== 'care' || config.oidc) throw new Error('Local care lab required');
      assertLabDatabase(config.database);
    }
    const authorization = AuthorizationModule.register(
      config.enforcePermissions ? SpiceDB.dev() : graph,
    );
    return {
      module: AppModule,
      imports: [
        TypeOrmModule.forRoot(databaseOptions(config.database)),
        JwtModule.register({ secret: config.jwtSecret }),
        authorization,
        DirectoryModule,
        CqrsModule.forRoot(),
        { module: SchedulingModule, providers: [{ provide: SETTINGS, useValue: config }] },
        ...(care
          ? [
              {
                module: CareModule,
                imports: [
                  { module: MedicalRecordsModule, imports: [authorization] },
                  authorization,
                ],
                providers: [
                  { provide: SETTINGS, useValue: config },
                  {
                    provide: VideoConferencePort,
                    useFactory: () =>
                      config.video ? new LiveKitAdapter(config.video, !!config.scribe) : null,
                  },
                  {
                    provide: PaymentProvider,
                    useExisting: config.stripe ? CheckoutService : SimulatedPayment,
                  },
                ],
              },
            ]
          : []),
        ...(timeline ? [DeliveryModule.register({ batchSize: 25, pollMs: 500 })] : []),
      ],
      controllers: [
        ...(cloud ? [Health, CloudWaiting] : []),
        ...(secure
          ? [AuthController, OidcController, PrivacyController, AvailabilityController]
          : []),
        ...(timeline || cloud ? [DocumentsController, TimelineController] : []),
      ],
      providers: [
        { provide: SETTINGS, useValue: config },
        ...(cloud ? [DrainState, JoinWaitingListHandler, MatchWaitingTicketHandler] : []),
        ...(timeline || cloud ? [{ provide: Breaker, useFactory: () => new Breaker() }] : []),
        Identity,
        Workspaces,
        ...(secure ? [Availability, ...availabilityHandlers] : []),
        { provide: APP_GUARD, useClass: AccessGuard },
      ],
    };
  }
}

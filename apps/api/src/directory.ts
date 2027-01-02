import {
  Body,
  Controller,
  ForbiddenException,
  ConflictException,
  Get,
  Header,
  Injectable,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOkResponse,
  ApiPropertyOptional,
  ApiCreatedResponse,
  ApiProperty,
  ApiConflictResponse,
} from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import {
  Current,
  encode,
  LocalRegistration,
  Needs,
  Public,
  Roles,
  Site,
} from './access/access';
import type { Clinic } from '@careflow/contracts';
import { Actor, RuleViolation } from './appointments/domain';
import { Member, Slot, Visit } from './db/schema';
import { sampleClinicians } from './db/sample-schedule';
import { audit } from './db/audit';
import { DoctorInput, Page, PatientInput, PracticeFilter, SlotFilter, SlotInput } from './dto';

@Injectable()
export class Directory {
  constructor(private readonly db: DataSource) {}
  async register(clinic: Clinic, input: PatientInput | DoctorInput) {
    const { handle, name } = input;
    const id = randomUUID();
    const password = await encode(input.password);
    const details =
      input instanceof PatientInput
        ? {
            role: 'patient' as const,
            profile: { history: input.history, allergies: input.allergies },
          }
        : {
            role: 'practitioner' as const,
            specialty: input.specialty,
            qualification: input.qualification,
          };
    await this.db.transaction(async (tx) => {
      if (details.role === 'patient') {
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,25))', [handle]);
        if ((await tx.query('SELECT 1 FROM patient_accounts WHERE handle=$1', [handle])).length)
          throw new ConflictException();
      }
      await tx.getRepository(Member).insert({ id, clinic, handle, name, password, ...details });
    });
    return { id, clinic, name, handle, role: details.role };
  }
  async doctors(clinic: Clinic, page: Page) {
    const doctors = await this.db.getRepository(Member).find({
      where: { clinic, role: 'practitioner', accessState: 'active' },
      take: page.limit,
      skip: page.offset,
      order: { handle: 'ASC' },
    });
    return doctors.map((doctor) => {
      const sample = sampleClinicians.get(doctor.handle);
      if (!sample) return doctor;
      // Also cover existing lab databases without overwriting stored member records.
      const { name, specialty, qualification, languages } = sample;
      return { ...doctor, name, specialty, qualification, languages };
    });
  }
  async profile(actor: Actor, id: string) {
    const { clinic } = actor;
    const allowed =
      actor.role === 'patient'
        ? actor.id === id
        : actor.role === 'practitioner' &&
          (await this.db
            .getRepository(Visit)
            .createQueryBuilder('a')
            .where(
              'a.clinic=:clinic AND a.patientId=:id AND a.doctorId=:doctor AND a.status IN (:...statuses)',
              { clinic, id, doctor: actor.id, statuses: ['in_progress', 'completed'] },
            )
            .getExists());
    if (!allowed) throw new ForbiddenException();
    const patient = await this.db.getRepository(Member).findOne({
      where: { clinic, id, role: 'patient' },
      select: { id: true, name: true, profile: true },
    });
    if (!patient) throw new RuleViolation('missing');
    await audit(this.db.manager, actor, 'profile.read', id);
    return patient;
  }
  async publish(actor: Actor, input: SlotInput) {
    const { clinic } = actor;
    const { doctorId } = input;
    if (actor.role === 'practitioner' && actor.id !== doctorId) throw new ForbiddenException();
    if (
      !(await this.db
        .getRepository(Member)
        .existsBy({ id: doctorId, clinic, role: 'practitioner', accessState: 'active' }))
    )
      throw new RuleViolation('missing');
    const startsAt = new Date(input.startsAt);
    if (+startsAt <= Date.now()) throw new RuleViolation('past');
    const slot = { clinic, id: randomUUID(), doctorId, startsAt };
    await this.db.getRepository(Slot).insert(slot);
    return slot;
  }
  practices(actor: Actor, filter: PracticeFilter) {
    // Read all eligible times, independent of the selected site's paged calendar.
    return this.db.query<PracticeView[]>(
      `
      WITH openings AS (
        SELECT offered.id, min(s."startsAt") AS next_at
        FROM slots s CROSS JOIN LATERAL unnest(s.option_ids) offered(id)
        WHERE s.clinic=$1 AND EXISTS (SELECT 1 FROM members d WHERE d.id=s."doctorId" AND d.clinic=s.clinic AND d.access_state='active') AND s.published AND s."startsAt">now()
          AND ($4::uuid IS NULL OR s."doctorId"=$4)
          AND NOT cancellation_hold(s.id)
          AND NOT EXISTS (SELECT FROM appointments a WHERE a.clinic=$1
            AND a."slotId"=s.id AND a.status<>'cancelled')
          AND NOT EXISTS (SELECT FROM appointments a WHERE a.clinic=$1
            AND a."patientId"=$2 AND a."startsAt"=s."startsAt" AND a.status<>'cancelled')
        GROUP BY offered.id
      ), history AS (
        SELECT terms #>> '{location,id}' AS site, max("startsAt") AS last_at
        FROM appointments WHERE clinic=$1 AND "patientId"=$2
          AND status='completed' AND terms->>'mode'='in_person'
        GROUP BY 1
      )
      SELECT o.id AS "optionId", l.latitude, l.longitude, l.locality,
        openings.next_at AS "nextAt", history.last_at AS "lastVisit"
      FROM service_options o
      JOIN healthcare_services h ON h.clinic=o.clinic AND h.id=o.service_id AND h.active
      JOIN locations l ON l.clinic=o.clinic AND l.id=o.location_id AND l.active
      LEFT JOIN openings ON openings.id=o.id
      LEFT JOIN history ON history.site=l.id
      WHERE o.clinic=$1 AND o.service_id=$3 AND o.mode='in_person'
      ORDER BY l.name,l.id
    `,
      [actor.clinic, actor.id, filter.serviceId, filter.doctorId ?? null],
    );
  }
  available(clinic: Clinic, filter: SlotFilter) {
    const query = this.db
      .getRepository(Slot)
      .createQueryBuilder('s')
      .where('s.clinic=:clinic AND s.published AND s.startsAt > now()', { clinic })
      .andWhere('NOT cancellation_hold(s.id)')
      .andWhere(
        `EXISTS (SELECT 1 FROM members d WHERE d.id=s."doctorId" AND d.clinic=s.clinic AND d.access_state='active')`,
      )
      .andWhere(
        `NOT EXISTS (SELECT 1 FROM appointments a WHERE a.clinic=s.clinic AND a."slotId"=s.id AND a.status <> 'cancelled')`,
      );
    if (filter.optionId)
      query.andWhere(
        `:optionId=ANY(s.option_ids) AND EXISTS (
      SELECT 1 FROM service_options o JOIN healthcare_services h ON h.clinic=o.clinic AND h.id=o.service_id
      LEFT JOIN locations l ON l.clinic=o.clinic AND l.id=o.location_id
      WHERE o.clinic=s.clinic AND o.id=:optionId AND h.active AND (o.location_id IS NULL OR l.active))`,
        { optionId: filter.optionId },
      );
    else query.andWhere('cardinality(s.option_ids)=0');
    if (filter.doctorId) query.andWhere('s.doctorId=:id', { id: filter.doctorId });
    return query
      .orderBy('s.startsAt', 'ASC')
      .addOrderBy('s.id', 'ASC')
      .take(filter.limit)
      .skip(filter.offset)
      .getMany();
  }
}

class RegisteredPatient {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: ['north', 'south', 'sandbox'] }) clinic!: Clinic;
  @ApiProperty({ enum: ['patient'] }) role!: 'patient';
  @ApiProperty() handle!: string;
  @ApiProperty() name!: string;
}

class PractitionerView {
  @ApiPropertyOptional({ type: [String] }) languages?: string[];
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() clinic!: string;
  @ApiProperty({ enum: ['practitioner'] }) role!: 'practitioner';
  @ApiProperty() name!: string;
  @ApiProperty() handle!: string;
  @ApiProperty() specialty!: string;
  @ApiProperty() qualification!: string;
}

class PracticeView {
  @ApiProperty({ format: 'uuid' }) optionId!: string;
  @ApiProperty({ type: Number, nullable: true }) latitude!: number | null;
  @ApiProperty({ type: Number, nullable: true }) longitude!: number | null;
  @ApiProperty({ type: String, nullable: true }) locality!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) nextAt!: Date | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) lastVisit!: Date | null;
}

class SlotView {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() clinic!: string;
  @ApiProperty({ format: 'uuid' }) doctorId!: string;
  @ApiProperty() startsAt!: Date;
}

@ApiTags('Directory')
@Controller()
export class DirectoryController {
  constructor(private readonly directory: Directory) {}
  @ApiCreatedResponse({ type: RegisteredPatient })
  @ApiConflictResponse({ description: 'Handle already registered at this clinic.' })
  @Public()
  @LocalRegistration()
  @Post('patients')
  patient(@Site() clinic: Clinic, @Body() input: PatientInput) {
    return this.directory.register(clinic, input);
  }
  @Roles('admin') @Post('practitioners') practitioner(
    @Site() clinic: Clinic,
    @Body() input: DoctorInput,
  ) {
    return this.directory.register(clinic, input);
  }
  @ApiOkResponse({ type: [PractitionerView] })
  @Get('practitioners')
  list(@Site() clinic: Clinic, @Query() page: Page) {
    return this.directory.doctors(clinic, page);
  }
  @Roles('admin', 'practitioner', 'receptionist') @Post('slots') publish(
    @Current() actor: Actor,
    @Body() body: SlotInput,
  ) {
    return this.directory.publish(actor, body);
  }
  @Roles('patient')
  @Header('Cache-Control', 'private, no-store')
  @ApiOkResponse({
    type: [PracticeView],
    description: 'Practice hints for the current patient. Confirm a current slot separately.',
  })
  @Get('practices')
  practices(@Current() actor: Actor, @Query() filter: PracticeFilter) {
    return this.directory.practices(actor, filter);
  }
  @ApiOkResponse({ type: [SlotView] })
  @Get('slots')
  slots(@Site() clinic: Clinic, @Query() filter: SlotFilter) {
    return this.directory.available(clinic, filter);
  }
}

@ApiTags('Privacy')
@Controller()
export class PrivacyController {
  constructor(
    private readonly directory: Directory,
    private readonly db: DataSource,
  ) {}
  @Get('patients/:id/profile') profile(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.directory.profile(actor, id);
  }
  @Needs('audit') @Get('audit') audit(@Site() clinic: Clinic, @Query() page: Page) {
    return this.db.query(
      'SELECT * FROM audit WHERE clinic=$1 ORDER BY seq DESC LIMIT $2 OFFSET $3',
      [clinic, page.limit, page.offset],
    );
  }
}

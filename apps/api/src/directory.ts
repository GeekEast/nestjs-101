import {
  Body,
  Controller,
  ForbiddenException,
  Get,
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
import { Current, encode, Needs, Public, Roles, Site } from './access/access';
import type { Clinic } from '@careflow/contracts';
import { Actor, RuleViolation } from './appointments/domain';
import { Member, Slot, Visit } from './db/schema';
import { sampleClinicians } from './db/sample-schedule';
import { audit } from './db/audit';
import { DoctorInput, Page, PatientInput, SlotFilter, SlotInput } from './dto';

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
    await this.db
      .getRepository(Member)
      .insert({ id, clinic, handle, name, password, ...details });
    return { id, clinic, name, handle, role: details.role };
  }
  async doctors(clinic: Clinic, page: Page) {
    const doctors = await this.db.getRepository(Member).find({
      where: { clinic, role: 'practitioner' },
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
        .existsBy({ id: doctorId, clinic, role: 'practitioner' }))
    )
      throw new RuleViolation('missing');
    const startsAt = new Date(input.startsAt);
    if (+startsAt <= Date.now()) throw new RuleViolation('past');
    const slot = { clinic, id: randomUUID(), doctorId, startsAt };
    await this.db.getRepository(Slot).insert(slot);
    return slot;
  }
  available(clinic: Clinic, filter: SlotFilter) {
    const query = this.db
      .getRepository(Slot)
      .createQueryBuilder('s')
      .where('s.clinic=:clinic AND s.published AND s.startsAt > now()', { clinic })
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

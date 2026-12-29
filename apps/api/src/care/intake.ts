import { CommandBus, CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { Body, Controller, Get, Injectable, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { IsIn, IsInt, IsString, Max, MaxLength, Min } from 'class-validator';
import { DataSource, EntityManager } from 'typeorm';
import { Current, Roles } from '../access/access';
import { Actor, RuleViolation } from '../appointments/domain';
import { visit } from '../db/appointments';
import { audit } from '../db/audit';

export class IntakeAnswers {
  @ApiProperty({ maxLength: 120 }) @IsString() @MaxLength(120) reason!: string;
  @ApiProperty({ maxLength: 800 }) @IsString() @MaxLength(800) symptoms!: string;
  @ApiProperty({ maxLength: 80 }) @IsString() @MaxLength(80) duration!: string;
  @ApiProperty({ maxLength: 400 }) @IsString() @MaxLength(400) allergies!: string;
  @ApiProperty({ maxLength: 400 }) @IsString() @MaxLength(400) medications!: string;
}

class SaveIntake extends IntakeAnswers {
  @ApiProperty({ enum: ['draft', 'submit'] }) @IsIn(['draft', 'submit']) action!:
    'draft' | 'submit';
  @ApiProperty({ type: 'integer', minimum: 0 })
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  expectedRevision!: number;
}

export class SubmittedIntake extends IntakeAnswers {
  @ApiProperty({ type: 'integer' }) revision!: number;
}

class PatientIntake {
  @ApiProperty({ type: 'integer' }) revision!: number;
  @ApiPropertyOptional() draft?: IntakeAnswers;
  @ApiPropertyOptional() submitted?: SubmittedIntake;
}

@Injectable()
export class IntakeService {
  constructor(private readonly db: DataSource) {}

  private async current(tx: EntityManager, actor: Actor, id: string): Promise<PatientIntake> {
    // Start, cancellation and intake writes serialize on the same appointment.
    const appointment = await visit(tx, actor, id, true);
    if (actor.role !== 'patient') throw new RuleViolation('missing');
    if (appointment.status !== 'scheduled') throw new RuleViolation('transition');
    const [row] = await tx.query(
      'SELECT intake FROM charts WHERE clinic=$1 AND "appointmentId"=$2',
      [actor.clinic, id],
    );
    return row.intake;
  }

  read(actor: Actor, id: string) {
    return this.db.transaction(async (tx) => {
      const current = await this.current(tx, actor, id);
      await audit(tx, actor, 'intake.read', id);
      return current;
    });
  }

  save(actor: Actor, id: string, input: SaveIntake) {
    return this.db.transaction(async (tx) => {
      const current = await this.current(tx, actor, id);
      if (current.revision !== input.expectedRevision) throw new RuleViolation('stale');
      const revision = current.revision + 1;
      const answers = {
        reason: input.reason.trim(),
        symptoms: input.symptoms.trim(),
        duration: input.duration.trim(),
        allergies: input.allergies.trim(),
        medications: input.medications.trim(),
      };
      if (input.action === 'submit' && !answers.reason) throw new RuleViolation('incomplete');
      const next: PatientIntake =
        input.action === 'submit'
          ? { revision, submitted: { ...answers, revision } }
          : { ...current, revision, draft: answers };
      await tx.query('UPDATE charts SET intake=$3 WHERE clinic=$1 AND "appointmentId"=$2', [
        actor.clinic,
        id,
        next,
      ]);
      await audit(tx, actor, 'intake.' + input.action, id);
      return next;
    });
  }
}

@ApiTags('Pre-consultation intake')
@Controller('appointments/:id/intake')
export class IntakeController {
  constructor(
    private readonly commands: CommandBus,
    private readonly intake: IntakeService,
  ) {}

  @Get()
  @Roles('patient')
  @ApiOkResponse({ type: PatientIntake })
  read(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.intake.read(actor, id);
  }

  @Post()
  @Roles('patient')
  @ApiCreatedResponse({ type: PatientIntake })
  save(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: SaveIntake,
  ) {
    return this.commands.execute(new SavePatientIntake(actor, id, input));
  }
}

export class SavePatientIntake {
  constructor(
    readonly actor: Actor,
    readonly id: string,
    readonly input: SaveIntake,
  ) {}
}
@CommandHandler(SavePatientIntake)
export class SavePatientIntakeHandler implements ICommandHandler<SavePatientIntake> {
  constructor(private readonly intake: IntakeService) {}
  execute({ actor, id, input }: SavePatientIntake) {
    return this.intake.save(actor, id, input);
  }
}
export const intakeHandlers = [SavePatientIntakeHandler];

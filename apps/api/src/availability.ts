import { CommandBus, CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Injectable,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import {
  ArrayNotEmpty,
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsUUID,
  ValidateIf,
  IsDateString,
  Matches,
} from 'class-validator';
import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { Current, Roles } from './access/access';
import { Actor, RuleViolation } from './appointments/domain';
import { audit } from './db/audit';

import { readCatalogue } from './catalogue';
import { TermsView } from './terms-view';

class Week {
  @ApiProperty({ format: 'date', description: 'First Sydney calendar date, inclusive' })
  @IsDateString({ strict: true })
  @Matches(/^[1-9]\d{3}-\d\d-\d\d$/)
  from!: string;
}
const grid = /^[1-9]\d{3}-\d\d-\d\dT(?:[01]\d|2[0-3]):(?:00|30):00Z$/;
class RangeInput {
  @ApiPropertyOptional({ type: [String] })
  @ValidateIf((_, v) => v !== undefined)
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(32)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  optionIds?: string[];
  @ApiProperty({ format: 'date-time', example: '2035-02-01T22:00:00Z' })
  @IsDateString({ strict: true })
  @Matches(grid)
  startsAt!: string;
  @ApiProperty({
    format: 'date-time',
    description: 'Exclusive end',
    example: '2035-02-02T01:00:00Z',
  })
  @IsDateString({ strict: true })
  @Matches(grid)
  endsAt!: string;
}
class Published {
  @ApiProperty() count!: number;
}
class ScheduleEntry {
  @ApiPropertyOptional() held?: boolean;
  @ApiPropertyOptional({ type: [String] }) optionIds?: string[];
  @ApiPropertyOptional() terms?: TermsView;
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() startsAt!: Date;
  @ApiProperty({ type: String, nullable: true }) patientName!: string | null;
}

const day = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney' });
const halfHour = 1800000;
export function splitRange({ startsAt, endsAt }: RangeInput) {
  const start = Date.parse(startsAt),
    end = Date.parse(endsAt);
  if (start >= end || day.format(start) !== day.format(end - 1))
    throw new BadRequestException('Choose a range within one Sydney day');
  if (start <= Date.now()) throw new RuleViolation('past');
  return Array.from(
    { length: (end - start) / halfHour },
    (_, i) => new Date(start + i * halfHour),
  );
}

@Injectable()
export class Availability {
  constructor(private readonly db: DataSource) {}
  week({ id, clinic }: Actor, from: string): Promise<ScheduleEntry[]> {
    return this.db
      .query<ScheduleEntry[]>(
        `SELECT s.id,s."startsAt",s.option_ids AS "optionIds",a.terms,p.name AS "patientName",cancellation_hold(s.id) held
 FROM slots s
 LEFT JOIN appointments a ON a.clinic=s.clinic AND a."slotId"=s.id
   AND a."doctorId"=s."doctorId" AND a.status<>'cancelled'
 LEFT JOIN members p ON p.clinic=a.clinic AND p.id=a."patientId"
 WHERE s.clinic=$1 AND s."doctorId"=$2 AND s.published
   AND s."startsAt">=($3::date::timestamp AT TIME ZONE 'Australia/Sydney')
   AND s."startsAt"<(($3::date+7)::timestamp AT TIME ZONE 'Australia/Sydney')
 ORDER BY s."startsAt"`,
        [clinic, id, from],
      )
      .then((rows) =>
        rows.map(({ optionIds, terms, held, ...row }) => ({
          ...row,
          ...(held ? { held: true } : {}),
          ...(optionIds?.length ? { optionIds } : {}),
          ...(terms ? { terms } : {}),
        })),
      );
  }
  publish(actor: Actor, range: RangeInput) {
    const times = splitRange(range);
    return this.db.transaction(async (tx) => {
      const optionIds = range.optionIds ?? [];
      if (optionIds.length) {
        const catalogue = await readCatalogue(tx, actor.clinic);
        if (
          !catalogue.services.some((service) => {
            const selected = service.options.filter((o) => optionIds.includes(o.id));
            return (
              selected.length === optionIds.length &&
              selected.filter((o) => o.mode === 'in_person').length <= 1
            );
          })
        )
          throw new ConflictException('Choose active options for one service');
      }
      // Acquire keys in time order. An overlap rolls back every slot and audit entry.
      const rows: { id: string }[] = await tx.query(
        `INSERT INTO slots(id,clinic,"doctorId","startsAt",option_ids)
 SELECT id,$1,$2,t,$5::uuid[] FROM unnest($3::uuid[],$4::timestamptz[]) AS input(id,t) ORDER BY t
 ON CONFLICT (clinic,"doctorId","startsAt") DO UPDATE SET published=true,option_ids=EXCLUDED.option_ids
 WHERE NOT slots.published RETURNING id`,
        [actor.clinic, actor.id, times.map(() => randomUUID()), times, optionIds],
      );
      if (rows.length !== times.length)
        throw new ConflictException('Range overlaps a published slot');
      for (const row of rows) await audit(tx, actor, 'slot.published', row.id);
      return { count: rows.length };
    });
  }
  withdraw(actor: Actor, id: string) {
    return this.db.transaction(async (tx) => {
      const [slot] = await tx.query(
        `SELECT "startsAt" FROM slots WHERE clinic=$1 AND "doctorId"=$2 AND id=$3 AND published FOR UPDATE`,
        [actor.clinic, actor.id, id],
      );
      if (!slot) throw new RuleViolation('missing');
      if (+slot.startsAt <= Date.now()) throw new RuleViolation('past');
      // The publication foreign key also checks concurrent bookings and reschedules.
      await tx.query(
        'UPDATE slots SET published=false WHERE clinic=$1 AND "doctorId"=$2 AND id=$3',
        [actor.clinic, actor.id, id],
      );
      await audit(tx, actor, 'slot.withdrawn', id);
    });
  }
}

@ApiTags('Clinician')
@Controller('clinician/availability')
export class AvailabilityController {
  constructor(
    private readonly commands: CommandBus,
    private readonly service: Availability,
  ) {}
  @Get()
  @Roles('practitioner')
  @ApiOkResponse({ type: [ScheduleEntry] })
  week(@Current() actor: Actor, @Query() query: Week) {
    return this.service.week(actor, query.from);
  }
  @Post()
  @Roles('practitioner')
  @ApiCreatedResponse({ type: Published })
  @ApiConflictResponse({ description: 'Overlap. No changes applied.' })
  publish(@Current() actor: Actor, @Body() range: RangeInput) {
    return this.commands.execute(new PublishAvailability(actor, range));
  }
  @Delete(':id')
  @HttpCode(204)
  @Roles('practitioner')
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'An active visit owns this time.' })
  withdraw(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.commands.execute(new WithdrawAvailability(actor, id));
  }
}

export class PublishAvailability {
  constructor(
    readonly actor: Actor,
    readonly range: RangeInput,
  ) {}
}
@CommandHandler(PublishAvailability)
export class PublishAvailabilityHandler implements ICommandHandler<PublishAvailability> {
  constructor(private readonly service: Availability) {}
  execute({ actor, range }: PublishAvailability) {
    return this.service.publish(actor, range);
  }
}

export class WithdrawAvailability {
  constructor(
    readonly actor: Actor,
    readonly id: string,
  ) {}
}
@CommandHandler(WithdrawAvailability)
export class WithdrawAvailabilityHandler implements ICommandHandler<WithdrawAvailability> {
  constructor(private readonly service: Availability) {}
  execute({ actor, id }: WithdrawAvailability) {
    return this.service.withdraw(actor, id);
  }
}
export const availabilityHandlers = [PublishAvailabilityHandler, WithdrawAvailabilityHandler];

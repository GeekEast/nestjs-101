import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOkResponse, ApiProperty, ApiTags, ApiNoContentResponse } from '@nestjs/swagger';
import { IsBoolean, IsInt, Min, Max } from 'class-validator';
import { DataSource } from 'typeorm';
import { Current, Roles } from '../access/access';
import type { Actor } from '../appointments/domain';
import { SETTINGS, Settings } from '../settings';
import { Page } from '../dto';
import type { Notice } from './timing';

class NotificationPreferences {
  @ApiProperty({ type: 'integer', minimum: 0 })
  @IsInt()
  @Min(0)
  @Max(2147483646)
  revision!: number;
  @ApiProperty() @IsBoolean() reminders!: boolean;
  @ApiProperty() @IsBoolean() email!: boolean;
}
class PatientNotification {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: ['booked', 'rescheduled', 'cancelled', 'day', 'soon'] }) kind!: Notice;
  @ApiProperty({ type: String, format: 'date-time' }) startsAt!: Date;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: Date;
  @ApiProperty() read!: boolean;
  @ApiProperty({ enum: ['off', 'pending', 'sending', 'captured', 'uncertain', 'skipped'] })
  email!: string;
}
class NotificationFeed {
  @ApiProperty({ type: [PatientNotification] }) items!: PatientNotification[];
  @ApiProperty({ type: 'integer' }) unread!: number;
  @ApiProperty({ type: 'integer' }) total!: number;
  @ApiProperty() preferences!: NotificationPreferences;
}

@ApiTags('Notifications')
@Controller('notifications')
export class NotificationController {
  constructor(
    private readonly db: DataSource,
    @Inject(SETTINGS) private readonly config: Settings,
  ) {}
  private scope(actor: Actor) {
    if (!this.config.notifications || actor.role !== 'patient') throw new NotFoundException();
    return [actor.clinic, actor.id];
  }
  @Get()
  @Roles('patient')
  @ApiOkResponse({ type: NotificationFeed })
  async list(@Current() actor: Actor, @Query() page: Page): Promise<NotificationFeed> {
    const args = this.scope(actor);
    return this.db.transaction('REPEATABLE READ', async (tx) => {
      const [preferences] = await tx.query(
        'SELECT revision,reminders,email FROM notification_preferences WHERE clinic=$1 AND patient_id=$2',
        args,
      );
      const [counts] = await tx.query(
        `SELECT count(*)::int total, count(*) FILTER (WHERE read_at IS NULL)::int unread
    FROM notifications WHERE clinic=$1 AND patient_id=$2`,
        args,
      );
      const items = await tx.query(
        `SELECT id,kind,starts_at "startsAt",created_at "createdAt",read_at IS NOT NULL AS read,email
    FROM notifications WHERE clinic=$1 AND patient_id=$2 ORDER BY created_at DESC,id DESC LIMIT $3 OFFSET $4`,
        [...args, page.limit, page.offset],
      );
      return {
        ...counts,
        items,
        preferences: preferences ?? { revision: 0, reminders: true, email: true },
      };
    });
  }
  @Put('preferences')
  @Roles('patient')
  @ApiOkResponse({ type: NotificationPreferences })
  async save(@Current() actor: Actor, @Body() input: NotificationPreferences) {
    const [row] = await this.db.query(
      input.revision === 0
        ? `INSERT INTO notification_preferences(clinic,patient_id,reminders,email,revision) VALUES($1,$2,$3,$4,1)
    ON CONFLICT DO NOTHING RETURNING revision,reminders,email`
        : `WITH saved AS (UPDATE notification_preferences SET reminders=$3,email=$4,revision=revision+1
    WHERE clinic=$1 AND patient_id=$2 AND revision=$5 RETURNING revision,reminders,email) SELECT * FROM saved`,
      [
        ...this.scope(actor),
        input.reminders,
        input.email,
        ...(input.revision ? [input.revision] : []),
      ],
    );
    if (!row) throw new ConflictException();
    return row;
  }
  @Post(':id/read')
  @Roles('patient')
  @HttpCode(204)
  @ApiNoContentResponse()
  async read(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    const [, affected] = await this.db.query(
      'UPDATE notifications SET read_at=coalesce(read_at,now()) WHERE clinic=$1 AND patient_id=$2 AND id=$3',
      [...this.scope(actor), id],
    );
    if (!affected) throw new NotFoundException();
  }
  @Post('read')
  @Roles('patient')
  @HttpCode(204)
  @ApiNoContentResponse()
  async readAll(@Current() actor: Actor) {
    await this.db.query(
      'UPDATE notifications SET read_at=now() WHERE clinic=$1 AND patient_id=$2 AND read_at IS NULL',
      this.scope(actor),
    );
  }
}

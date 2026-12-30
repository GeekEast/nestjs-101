import { visibleRecall } from './recall';
import { CommandHandler, QueryHandler, ICommandHandler, IQueryHandler } from '@nestjs/cqrs';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { Actor } from '../appointments/domain';
import { SETTINGS, Settings } from '../settings';
import type { Page } from '../dto';
import type { NotificationPreferences } from './views';
@Injectable()
export class NotificationAccess {
  constructor(@Inject(SETTINGS) private readonly config: Settings) {}
  scope(actor: Actor) {
    if (!this.config.notifications || actor.role !== 'patient') throw new NotFoundException();
    return [actor.clinic, actor.id];
  }
}

export class SaveNotificationPreferences {
  constructor(
    readonly actor: Actor,
    readonly input: NotificationPreferences,
  ) {}
}
@CommandHandler(SaveNotificationPreferences)
export class SaveNotificationPreferencesHandler implements ICommandHandler<SaveNotificationPreferences> {
  constructor(
    private readonly db: DataSource,
    private readonly access: NotificationAccess,
  ) {}
  async execute({ actor, input }: SaveNotificationPreferences) {
    const [row] = await this.db.query(
      input.revision === 0
        ? `INSERT INTO notification_preferences(clinic,patient_id,reminders,email,revision) VALUES($1,$2,$3,$4,1)
    ON CONFLICT DO NOTHING RETURNING revision,reminders,email`
        : `WITH saved AS (UPDATE notification_preferences SET reminders=$3,email=$4,revision=revision+1
    WHERE clinic=$1 AND patient_id=$2 AND revision=$5 RETURNING revision,reminders,email) SELECT * FROM saved`,
      [
        ...this.access.scope(actor),
        input.reminders,
        input.email,
        ...(input.revision ? [input.revision] : []),
      ],
    );
    if (!row) throw new ConflictException();
    return row;
  }
}

export class MarkNotificationRead {
  constructor(
    readonly actor: Actor,
    readonly id: string,
  ) {}
}
@CommandHandler(MarkNotificationRead)
export class MarkNotificationReadHandler implements ICommandHandler<MarkNotificationRead> {
  constructor(
    private readonly db: DataSource,
    private readonly access: NotificationAccess,
  ) {}
  async execute({ actor, id }: MarkNotificationRead) {
    const [, affected] = await this.db.query(
      'UPDATE notifications SET read_at=coalesce(read_at,now()) WHERE clinic=$1 AND patient_id=$2 AND id=$3',
      [...this.access.scope(actor), id],
    );
    if (!affected) throw new NotFoundException();
  }
}

export class MarkAllNotificationsRead {
  constructor(readonly actor: Actor) {}
}
@CommandHandler(MarkAllNotificationsRead)
export class MarkAllNotificationsReadHandler implements ICommandHandler<MarkAllNotificationsRead> {
  constructor(
    private readonly db: DataSource,
    private readonly access: NotificationAccess,
  ) {}
  async execute({ actor }: MarkAllNotificationsRead) {
    await this.db.query(
      'UPDATE notifications SET read_at=now() WHERE clinic=$1 AND patient_id=$2 AND read_at IS NULL',
      this.access.scope(actor),
    );
  }
}

export class GetNotificationFeed {
  constructor(
    readonly actor: Actor,
    readonly page: Page,
    readonly withRecalls = false,
  ) {}
}
@QueryHandler(GetNotificationFeed)
export class GetNotificationFeedHandler implements IQueryHandler<GetNotificationFeed> {
  constructor(
    private readonly db: DataSource,
    private readonly access: NotificationAccess,
  ) {}
  async execute({ actor, page, withRecalls }: GetNotificationFeed) {
    const visible = withRecalls
      ? `AND (kind<>'recall' OR ${visibleRecall})`
      : "AND kind<>'recall'";
    const args = this.access.scope(actor);
    return this.db.transaction('REPEATABLE READ', async (tx) => {
      const [preferences] = await tx.query(
        'SELECT revision,reminders,email FROM notification_preferences WHERE clinic=$1 AND patient_id=$2',
        args,
      );
      const [counts] = await tx.query(
        `SELECT count(*)::int total, count(*) FILTER (WHERE read_at IS NULL)::int unread
    FROM notifications WHERE clinic=$1 AND patient_id=$2 ${visible}`,
        args,
      );
      const items = await tx.query(
        `SELECT id,kind,starts_at "startsAt",created_at "createdAt",read_at IS NOT NULL AS read,email
    FROM notifications WHERE clinic=$1 AND patient_id=$2 ${visible} ORDER BY created_at DESC,id DESC LIMIT $3 OFFSET $4`,
        [...args, page.limit, page.offset],
      );
      return {
        ...counts,
        items,
        preferences: preferences ?? { revision: 0, reminders: true, email: true },
      };
    });
  }
}
export const notificationHandlers = [
  NotificationAccess,
  SaveNotificationPreferencesHandler,
  MarkNotificationReadHandler,
  MarkAllNotificationsReadHandler,
  GetNotificationFeedHandler,
];

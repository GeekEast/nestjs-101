import { ApiProperty, OmitType } from '@nestjs/swagger';
import { IsBoolean, IsInt, Min, Max } from 'class-validator';
import type { Notice } from './timing';
export class NotificationPreferences {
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
export class NotificationFeed {
  @ApiProperty({ type: [PatientNotification] }) items!: PatientNotification[];
  @ApiProperty({ type: 'integer' }) unread!: number;
  @ApiProperty({ type: 'integer' }) total!: number;
  @ApiProperty() preferences!: NotificationPreferences;
}
class InboxItem extends OmitType(PatientNotification, ['kind'] as const) {
  @ApiProperty({ enum: ['booked', 'rescheduled', 'cancelled', 'day', 'soon', 'recall'] })
  kind!: Notice | 'recall';
}
export class PatientInbox extends OmitType(NotificationFeed, ['items'] as const) {
  @ApiProperty({ type: [InboxItem] }) items!: InboxItem[];
}

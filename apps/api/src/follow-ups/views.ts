import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsObject,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import type { ReturnWindow, Decision } from './domain';
const day = /^\d{4}-\d{2}-\d{2}$/;
const modes = ['video', 'in_person'] as const;
const optional = (_: unknown, v: unknown) => v !== undefined;
export class ReturnPlan implements ReturnWindow {
  @ApiProperty({ format: 'date' }) @Matches(day) @IsDateString({ strict: true }) from!: string;
  @ApiProperty({ format: 'date' }) @Matches(day) @IsDateString({ strict: true }) to!: string;
  @ApiProperty() @IsBoolean() anyDoctor!: boolean;
  @ApiProperty({ enum: [...modes], isArray: true })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsIn(modes, { each: true })
  modes!: ReturnWindow['modes'];
}
class Revision {
  @ApiProperty({ type: 'integer' }) @IsInt() @Min(1) @Max(2147483646) revision!: number;
}
export class FollowUpChange extends Revision implements Decision {
  @ApiProperty({
    enum: [
      'edit',
      'withdraw',
      'reopen',
      'help',
      'decline',
      'callback',
      'unreachable',
      'review',
    ],
  })
  @IsIn(['edit', 'withdraw', 'reopen', 'help', 'decline', 'callback', 'unreachable', 'review'])
  action!: Decision['action'];
  @ApiPropertyOptional({ enum: ['elsewhere', 'unneeded'] })
  @ValidateIf(optional)
  @IsIn(['elsewhere', 'unneeded'])
  reason?: Decision['reason'];
  @ApiPropertyOptional({ format: 'date' })
  @ValidateIf(optional)
  @Matches(day)
  @IsDateString({ strict: true })
  callback?: string;
  @ApiPropertyOptional({ type: ReturnPlan })
  @ValidateIf(optional)
  @IsObject()
  @ValidateNested()
  @Type(() => ReturnPlan)
  plan?: ReturnPlan;
}
export class FollowUpBooking extends Revision {
  @ApiProperty() @IsUUID() patientId!: string;
  @ApiProperty() @IsUUID() slotId!: string;
  @ApiProperty() @IsUUID() optionId!: string;
  @ApiProperty() @Matches(/^[a-f0-9]{64}$/) quote!: string;
  @ApiProperty() @IsBoolean() acceptOutside!: boolean;
}
export class OpeningWeek {
  @ApiProperty({ format: 'date' }) @Matches(day) @IsDateString({ strict: true }) from!: string;
}
export class FollowUpOpening {
  @ApiProperty() slotId!: string;
  @ApiProperty() doctorId!: string;
  @ApiProperty() doctor!: string;
  @ApiProperty() startsAt!: Date;
  @ApiProperty() optionId!: string;
  @ApiProperty() quote!: string;
  @ApiProperty() cents!: number;
  @ApiProperty({ enum: [...modes] }) mode!: ReturnWindow['modes'][number];
  @ApiPropertyOptional() location?: string;
  @ApiPropertyOptional() address?: string;
}
class FollowUpEvent {
  @ApiProperty() at!: Date;
  @ApiProperty() action!: string;
  @ApiPropertyOptional() reason?: string;
  @ApiPropertyOptional() callback?: string;
  @ApiProperty() outside!: boolean;
  @ApiProperty() byReception!: boolean;
}
export class FollowUpView extends ReturnPlan {
  @ApiProperty() source!: string;
  @ApiProperty() service!: string;
  @ApiProperty() patientId!: string;
  @ApiProperty() patient!: string;
  @ApiProperty() doctorId!: string;
  @ApiProperty() doctor!: string;
  @ApiProperty() revision!: number;
  @ApiProperty({ enum: ['open', 'booked', 'completed', 'declined', 'withdrawn'] }) state!:
    'open' | 'booked' | 'completed' | 'declined' | 'withdrawn';
  @ApiProperty() help!: boolean;
  @ApiProperty() review!: boolean;
  @ApiPropertyOptional() callback?: string;
  @ApiPropertyOptional() booking?: string;
  @ApiPropertyOptional({ type: Date }) startsAt?: Date;
  @ApiPropertyOptional() bookedWith?: string;
  @ApiPropertyOptional() instructions?: string;
  @ApiProperty({ type: [FollowUpEvent] }) events!: FollowUpEvent[];
}

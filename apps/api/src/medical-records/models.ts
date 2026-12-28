import { ApiProperty as Field, ApiPropertyOptional as Optional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsUUID,
  IsIn,
  IsInt,
  Min,
  Max,
  Matches,
  IsBoolean,
  IsString,
  Length,
  ValidateIf,
} from 'class-validator';

const clinics = ['north', 'south'] as const;
export type Site = (typeof clinics)[number];
const optional = () => ValidateIf((_, value) => value !== undefined);
export class OtherClinic {
  @Field({ enum: [...clinics] }) @IsIn(clinics) clinic!: Site;
}
export class Sharing extends OtherClinic {
  @Field() @IsBoolean() enabled!: boolean;
  @Field({ type: 'integer' }) @IsInt() @Min(0) @Max(2147483646) expectedRevision!: number;
}
export class RecordScope {
  @Optional({ format: 'uuid' }) @optional() @IsUUID() appointmentId?: string;
}

const filters = ['visit', 'allergy', 'medication', 'condition', 'review'] as const;
export class TimelineQuery extends RecordScope {
  @Optional({ enum: [...filters] }) @optional() @IsIn(filters) kind?: (typeof filters)[number];
  @Optional({ format: 'uuid' }) @optional() @IsUUID() entryId?: string;
  @Optional({ maxLength: 64 }) @optional() @IsString() @Length(1, 64) clinician?: string;
  @Optional({ type: 'integer' })
  @optional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(36500)
  days?: number;
  @Optional({ type: 'integer' })
  @optional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100000)
  offset?: number;
}

export class RecordChange {
  @Field({ format: 'uuid' }) entryId!: string;
  @Field({ type: 'integer' }) revision!: number;
  @Field({ format: 'uuid' }) appointmentId!: string;
  @Field({ format: 'date-time' }) recordedAt!: Date;
  @Field() author!: string;
  @Field({ enum: [...filters] }) kind!: (typeof filters)[number];
  @Field() label!: string;
  @Field() detail!: string;
  @Field() status!: string;
  @Optional() severity?: string;
  @Optional() source?: string;
  @Optional() verification?: string;
  @Optional() reason?: string;
  @Optional() followUp?: string;
  @Optional() mode?: string;
}
export class TimelinePage {
  @Field({ type: [RecordChange] }) items!: RecordChange[];
  @Field() more!: boolean;
}
export class SharedRecordItem {
  @Field({ enum: ['allergy', 'condition', 'medication'] }) kind!: string;
  @Field() label!: string;
  @Field() detail!: string;
  @Optional() severity?: string;
  @Field({ format: 'date-time' }) recordedAt!: Date;
}
export class RecordOverview {
  @Field({ enum: [...clinics] }) clinic!: Site;
  @Field({ enum: ['unknown', 'none-known', 'recorded'] }) allergyStatus!:
    'unknown' | 'none-known' | 'recorded';
  @Field({ type: 'integer' }) allergyRevision!: number;
  @Field({ type: [RecordChange] }) items!: RecordChange[];
  @Field({ type: [RecordChange] }) recent!: RecordChange[];
  @Field({ type: [SharedRecordItem] }) shared!: SharedRecordItem[];
  // Only patients see membership and sharing settings.
  @Optional() linked?: boolean;
  @Optional() sharing?: boolean;
  @Optional({ type: 'integer' }) sharingRevision?: number;
}

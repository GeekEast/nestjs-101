import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { Transform } from 'class-transformer';

class Registration {
  @ApiProperty({ example: 'Alex Demo' })
  @IsString()
  @Matches(/\S/)
  @MaxLength(80)
  name!: string;
  @ApiProperty({ format: 'password', minLength: 12 })
  @IsString()
  @Length(12, 128)
  password!: string;
}
export class PatientInput extends Registration {
  @ApiProperty({ example: 'p_alex' }) @Matches(/^p_[a-z0-9_]{2,40}$/) handle!: string;
  @ApiPropertyOptional() @IsString() @MaxLength(300) allergies = '';
  @ApiPropertyOptional() @IsString() @MaxLength(500) history = '';
}
export class DoctorInput extends Registration {
  @ApiProperty({ example: 'dr_lee' }) @Matches(/^dr_[a-z0-9_]{2,40}$/) handle!: string;
  @ApiProperty() @IsString() @Length(1, 60) specialty!: string;
  @ApiProperty() @IsString() @Length(1, 60) qualification!: string;
}
export class SlotInput {
  @ApiProperty({ format: 'uuid' }) @IsUUID() doctorId!: string;
  @ApiProperty({ example: '2035-02-01T09:30:00Z' })
  @IsDateString({ strict: true })
  @Matches(/T\d\d:(00|30):00Z$/)
  startsAt!: string;
}
export class MoveInput {
  @ApiProperty({ format: 'uuid' }) @IsUUID() slotId!: string;
}
export class RescheduleInput extends MoveInput {
  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    description:
      'Version of the appointment reviewed by the caller. A stale version returns 409.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  expectedVersion?: number;
}
export class BookingRef extends MoveInput {
  @ApiProperty({ format: 'uuid' }) @IsUUID() patientId!: string;
}
export class BookInput extends BookingRef {
  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((b, v) => v !== undefined || b.quote !== undefined)
  @IsUUID()
  optionId?: string;
  @ApiPropertyOptional()
  @ValidateIf((b, v) => v !== undefined || b.optionId !== undefined)
  @Matches(/^[a-f0-9]{64}$/)
  quote?: string;
}
const IntegerText = () =>
  Transform(({ value }) =>
    typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value,
  );
export class Page {
  @ApiPropertyOptional({ type: 'integer', default: 20, minimum: 1, maximum: 100 })
  @IntegerText()
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
  @ApiPropertyOptional({ type: 'integer', default: 0, minimum: 0, maximum: 10000 })
  @IntegerText()
  @IsInt()
  @Min(0)
  @Max(10000)
  offset = 0;
}
export class PracticeFilter {
  @ApiProperty() @IsString() @Matches(/\S/) @MaxLength(128) serviceId!: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((_, v) => v !== undefined)
  @IsUUID()
  doctorId?: string;
}

export class SlotFilter extends Page {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only matching openings. Omit for legacy times without terms.',
  })
  @ValidateIf((_, v) => v !== undefined)
  @IsUUID()
  optionId?: string;
  @ApiPropertyOptional() @ValidateIf((_, v) => v !== undefined) @IsUUID() doctorId?: string;
}
const appointmentStates = ['scheduled', 'cancelled', 'in_progress', 'completed'];
export class AppointmentFilter extends Page {
  @ApiPropertyOptional({ enum: appointmentStates })
  @ValidateIf((_, v) => v !== undefined)
  @IsIn(appointmentStates)
  status?: string;
}

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { BookingTerms } from '@careflow/contracts';
import { CareLocation } from './catalogue';

export class TermsView implements BookingTerms {
  @ApiProperty({ format: 'uuid' }) optionId!: string;
  @ApiProperty() serviceId!: string;
  @ApiProperty() serviceName!: string;
  @ApiProperty({ type: 'integer', enum: [30] }) durationMinutes!: 30;
  @ApiProperty({ type: 'integer', minimum: 1 }) cents!: number;
  @ApiProperty({ enum: ['AUD'] }) currency!: 'AUD';
  @ApiProperty({ enum: ['video', 'phone', 'in_person'] }) mode!:
    'video' | 'phone' | 'in_person';
  @ApiPropertyOptional() location?: CareLocation;
}

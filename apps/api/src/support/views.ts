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
  Min,
} from 'class-validator';
import { TermsView } from '../terms-view';
import { CareCatalogue } from '../catalogue';

export class DeskDay {
  @ApiProperty({ format: 'date' })
  @Matches(/^\d{4}-\d\d-\d\d$/)
  @IsDateString({ strict: true })
  date!: string;
}
export class PatientSearch {
  @ApiProperty() @IsString() @Length(0, 64) text!: string;
}
export class DeskMember {
  @ApiProperty() id!: string;
  @ApiProperty() handle!: string;
  @ApiProperty() name!: string;
}
export class DeskOpening {
  @ApiProperty() id!: string;
  @ApiProperty() doctorId!: string;
  @ApiProperty() startsAt!: Date;
  @ApiProperty({ type: [String] }) optionIds!: string[];
}
export class DeskMessage {
  @ApiProperty() id!: string;
  @ApiProperty() kind!: string;
  @ApiProperty() createdAt!: Date;
  @ApiProperty({ enum: ['pending', 'sending', 'captured', 'uncertain', 'off', 'skipped'] })
  email!: string;
}
export class DeskInvoice {
  @ApiProperty({ enum: ['pending', 'paid', 'refunded'] }) status!: string;
  @ApiProperty() cents!: number;
  @ApiProperty() stripe!: boolean;
  @ApiPropertyOptional({ nullable: true }) review?: string;
  @ApiPropertyOptional({ nullable: true }) reviewedAt?: Date;
}
export class DeskVisit {
  @ApiPropertyOptional({ type: String, nullable: true }) followFrom?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) followTo?: string | null;
  @ApiProperty() id!: string;
  @ApiProperty() patient!: DeskMember;
  @ApiProperty() doctor!: DeskMember;
  @ApiProperty() startsAt!: Date;
  @ApiProperty() version!: number;
  @ApiProperty({ enum: ['scheduled', 'cancelled', 'in_progress', 'completed'] })
  status!: string;
  @ApiPropertyOptional({ nullable: true }) terms?: TermsView;
  @ApiProperty() arrived!: boolean;
  @ApiProperty() called!: boolean;
  @ApiPropertyOptional({ nullable: true }) invoice?: DeskInvoice;
  @ApiProperty({ type: [DeskMessage] }) messages!: DeskMessage[];
}
export class DeskSchedule {
  @ApiProperty() catalogue!: CareCatalogue;
  @ApiProperty({ type: [DeskVisit] }) visits!: DeskVisit[];
  @ApiProperty({ type: [DeskOpening] }) openings!: DeskOpening[];
  @ApiProperty({ type: [DeskMember] }) doctors!: DeskMember[];
}
export class DeskPatient {
  @ApiProperty() patient!: DeskMember;
  @ApiProperty({ type: [DeskVisit] }) visits!: DeskVisit[];
}
export class DeskAction {
  @ApiProperty() action!: string;
  @ApiProperty() at!: Date;
  @ApiProperty() staff!: string;
  @ApiProperty() patient!: DeskMember;
  @ApiPropertyOptional({ nullable: true }) reason?: string;
}
export class DeskBooking {
  @ApiProperty() @IsUUID() patientId!: string;
  @ApiProperty() @IsUUID() slotId!: string;
  @ApiProperty() @IsUUID() optionId!: string;
  @ApiProperty() @Matches(/^[a-f0-9]{64}$/) quote!: string;
}
export class DeskVersion {
  @ApiProperty() @IsInt() @Min(1) @Max(2147483647) expectedVersion!: number;
}
const reasons = ['Patient request', 'Clinic change', 'Booking correction'];
export class DeskCancel extends DeskVersion {
  @ApiProperty({ enum: reasons }) @IsIn(reasons) reason!: string;
}
export class DeskMove extends DeskCancel {
  @ApiProperty() @IsUUID() slotId!: string;
}
const review = ['Payment status unclear', 'Refund requested', 'Billing error'];
export class DeskReview {
  @ApiProperty({ enum: review }) @IsIn(review) reason!: string;
}
const reasonsRefund = ['Duplicate charge', 'Billing error', 'Service not provided'];
export class DeskRefund {
  @ApiProperty({ enum: reasonsRefund }) @IsIn(reasonsRefund) reason!: string;
}

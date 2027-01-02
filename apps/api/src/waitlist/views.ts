import { TermsView } from '../terms-view';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsUUID, Matches, ValidateIf } from 'class-validator';

const periods = ['any', 'morning', 'afternoon'] as const;
export class Preferences {
  @ApiProperty({ format: 'uuid' }) @IsUUID() optionId!: string;
  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((_, v) => v !== undefined)
  @IsUUID()
  doctorId?: string;
  @ApiProperty({ enum: [7, 14, 28], type: 'integer' }) @IsIn([7, 14, 28]) days!: number;
  @ApiProperty({ enum: periods }) @IsIn(periods) period!: (typeof periods)[number];
}
export class DecisionInput {
  @ApiProperty({ enum: ['waiting', 'offered'] }) @IsIn(['waiting', 'offered']) state!:
    'waiting' | 'offered';
}
export class AcceptInput {
  @ApiProperty({ format: 'uuid' }) @IsUUID() optionId!: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID() slotId!: string;
  @ApiProperty() @Matches(/^[a-f0-9]{64}$/) quote!: string;
}
export class WaitlistEntry {
  @ApiPropertyOptional() terms?: TermsView;
  @ApiPropertyOptional() quote?: string;
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) optionId!: string;
  @ApiProperty({ enum: ['waiting', 'offered'] }) state!: 'waiting' | 'offered';
  @ApiProperty({ enum: periods }) period!: (typeof periods)[number];
  @ApiProperty({ format: 'date' }) through!: string;
  @ApiPropertyOptional() patient?: string;
  @ApiPropertyOptional() doctor?: string;
  @ApiPropertyOptional({ format: 'uuid' }) slotId?: string;
  @ApiPropertyOptional() startsAt?: Date;
  @ApiPropertyOptional() deadline?: Date;
}
export class WaitlistBoard {
  @ApiProperty({ type: [WaitlistEntry] }) entries!: WaitlistEntry[];
  @ApiProperty() waiting!: number;
  @ApiProperty() offered!: number;
  @ApiPropertyOptional() invited!: number;
  @ApiPropertyOptional() accepted!: number;
  @ApiPropertyOptional() expired!: number;
}

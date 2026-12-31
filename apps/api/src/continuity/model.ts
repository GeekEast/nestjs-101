import { Type } from 'class-transformer';
import { ApiProperty as Field, ApiPropertyOptional as Optional } from '@nestjs/swagger';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsString,
  IsUUID,
  Length,
  Matches,
  NotContains,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

export const kinds = [
  'message',
  'reception',
  'task',
  'document',
  'investigation',
  'referral',
  'renewal',
] as const;
const actions = [
  'reply',
  'resolve',
  'reopen',
  'complete',
  'review',
  'result',
  'sent',
  'response',
  'approve',
  'decline',
  'cancel',
  'assign',
  'read',
  'acknowledge',
  'discuss',
  'contact',
  'close',
  'chase',
  'reviewDiscussion',
] as const;
const optional = () => ValidateIf((_, value) => value !== undefined);
export type Kind = (typeof kinds)[number];

export class NewItem {
  @Field({ format: 'uuid' }) @IsUUID() id!: string;
  @Field({ format: 'uuid' }) @IsUUID() visit!: string;
  @Field({ enum: [...kinds] }) @IsIn(kinds) kind!: Kind;
  @Field() @IsString() @Length(1, 100) @Matches(/\S/) title!: string;
  @Field() @IsString() @Length(1, 16000) @Matches(/\S/) body!: string;
  @Optional({ format: 'date' })
  @optional()
  @Matches(/^\d{4}-\d\d-\d\d$/)
  @IsDateString({ strict: true })
  due?: string;
  @Optional({ format: 'uuid' }) @optional() @IsUUID() assigned?: string;
  @Optional({ format: 'uuid' }) @optional() @IsUUID() medicine?: string;
  @Optional({ type: 'integer' }) @optional() @IsInt() @Min(1) medicineRevision?: number;
}
export class CareChange {
  @Field({ enum: [...actions] }) @IsIn(actions) action!: (typeof actions)[number];
  @Field({ type: 'integer' }) @IsInt() @Min(1) @Max(2147483646) revision!: number;
  @Optional() @optional() @IsString() @Length(1, 16000) @Matches(/\S/) body?: string;
  @Optional({ format: 'uuid' }) @optional() @IsUUID() assigned?: string;
}
class Choice {
  @Field() id!: string;
  @Field() name!: string;
}
class Medicine extends Choice {
  @Field({ type: 'integer' }) revision!: number;
  @Field() status!: string;
  @Field() detail!: string;
}
export class CareItem {
  @Field() id!: string;
  @Field() visit!: string;
  @Field({ enum: [...kinds] }) kind!: Kind;
  @Field() state!: string;
  @Field() title!: string;
  @Field() patient!: string;
  @Field() doctor!: string;
  @Field() updated!: string;
  @Field() unread!: boolean;
  @Optional() canAssign?: boolean;
  @Optional() tracking?: string;
  @Optional() covered?: boolean;
  @Optional({ nullable: true, type: String }) due!: string | null;
  @Optional({ nullable: true, type: String }) assigned!: string | null;
  @Field({ type: 'integer' }) revision!: number;
}
const filters = ['active', 'all', 'unread', 'overdue', 'mine'] as const;
export class CareSearch {
  @Optional({ type: 'integer', minimum: 1, maximum: 50, default: 25 })
  @optional()
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
  @Optional() @optional() @Matches(/^[A-Za-z0-9_-]{1,128}$/) after?: string;
  @Optional() @optional() @Matches(/^[A-Za-z0-9_-]{1,128}$/) visitAfter?: string;
  @Optional({ enum: [...kinds] }) @optional() @IsIn(kinds) kind?: Kind;
  @Optional({ enum: [...filters] })
  @optional()
  @IsIn(filters)
  status?: (typeof filters)[number];
  @Optional({ maxLength: 120 })
  @optional()
  @IsString()
  @Length(0, 120)
  @NotContains('\0')
  search?: string;
  @Optional({ format: 'uuid' }) @optional() @IsUUID() selected?: string;
}
export class CareBoard {
  @Optional() next?: string;
  @Optional() nextVisit?: string;
  @Optional({ type: 'integer' }) unread?: number;
  @Optional({ type: 'integer' }) overdue?: number;
  @Optional({ type: 'integer' }) total?: number;
  @Optional({ type: CareItem }) focused?: CareItem;
  @Field({ type: [CareItem] }) items!: CareItem[];
  @Field({ type: [Choice] }) visits!: Choice[];
  @Field({ type: [Choice] }) staff!: Choice[];
  @Field({ type: [Medicine] }) medicines!: Medicine[];
}
export class HistoryPage {
  @Optional({ type: 'integer', minimum: 1, maximum: 50 })
  @optional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
  @Optional({ type: 'integer', minimum: 1 })
  @optional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  before?: number;
}
export class Entry {
  @Field() action!: string;
  @Field() author!: string;
  @Field() at!: string;
  @Field() body!: string;
  @Field({ type: 'integer' }) revision!: number;
}

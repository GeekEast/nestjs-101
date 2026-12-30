import { ApiProperty as Field, ApiPropertyOptional as Optional } from '@nestjs/swagger';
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
  @Optional({ nullable: true, type: String }) due!: string | null;
  @Optional({ nullable: true, type: String }) assigned!: string | null;
  @Field({ type: 'integer' }) revision!: number;
}
export class CareBoard {
  @Field({ type: [CareItem] }) items!: CareItem[];
  @Field({ type: [Choice] }) visits!: Choice[];
  @Field({ type: [Choice] }) staff!: Choice[];
  @Field({ type: [Medicine] }) medicines!: Medicine[];
}
export class Entry {
  @Field() action!: string;
  @Field() author!: string;
  @Field() at!: string;
  @Field() body!: string;
  @Field({ type: 'integer' }) revision!: number;
}

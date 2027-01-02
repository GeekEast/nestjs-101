import { ApiProperty as Field, ApiPropertyOptional as Optional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsIn, IsOptional, Min, Max } from 'class-validator';
export class FilePage {
  @Optional({ type: 'integer', minimum: 0, default: 0 })
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2147483647)
  offset?: number;
}
const states = ['quarantined', 'review', 'shared', 'rejected', 'withdrawn', 'expired'] as const;
export class FileView {
  @Field({ format: 'uuid' }) id!: string;
  @Field({ format: 'uuid' }) visit!: string;
  @Field({ enum: ['pdf', 'png', 'jpg'] }) format!: string;
  @Field({ type: 'integer' }) bytes!: number;
  @Field({ type: 'integer' }) revision!: number;
  @Field({ format: 'date-time' }) startsAt!: string;
  @Field({ format: 'date-time' }) submitted!: string;
  @Field({ format: 'date-time' }) expires!: string;
  @Field() counterpart!: string;
  @Field() mine!: boolean;
  @Field() opened!: boolean;
  @Field({ enum: [...states] }) state!: (typeof states)[number];
}
const actions = ['share', 'reject', 'withdraw'] as const;
export class FileDecisionInput {
  @Field({ enum: [...actions] }) @IsIn(actions) action!: (typeof actions)[number];
  @Field({ type: 'integer' }) @IsInt() @Min(1) @Max(2147483647) revision!: number;
}

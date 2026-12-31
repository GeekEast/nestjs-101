import { Type } from 'class-transformer';
import { ApiProperty as Field, ApiPropertyOptional as Optional } from '@nestjs/swagger';
import { IsIn, IsInt, IsUUID, Max, Min, ValidateIf } from 'class-validator';

const actions = ['offer', 'accept', 'decline', 'revoke', 'return', 'dismiss'] as const;
const alerts = ['due', 'escalated', 'unowned', 'expired'] as const;
const optional = () => ValidateIf((_, v) => v !== undefined);
export class CareRouting {
  @Field({ enum: [...actions] }) @IsIn(actions) action!: (typeof actions)[number];
  @Field({ type: 'integer' }) @IsInt() @Min(1) @Max(2147483646) revision!: number;
  @Optional({ format: 'uuid' }) @optional() @IsUUID() to?: string;
  @Optional({ type: 'integer', enum: [8, 24, 48] })
  @optional()
  @IsIn([8, 24, 48])
  hours?: number;
  @Optional({ enum: [...alerts] }) @optional() @IsIn(alerts) alert?: (typeof alerts)[number];
}
export class ActionPage {
  @Optional({ type: 'integer' })
  @optional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(2147483646)
  offset?: number;
}
class Person {
  @Field() id!: string;
  @Field() name!: string;
}
class RoutingEvent {
  @Field() at!: string;
  @Field() action!: string;
  @Field() actor!: string;
  @Optional() recipient?: string;
}
export class CareAction {
  @Field() id!: string;
  @Field() kind!: string;
  @Field() step!: string;
  @Field({ type: 'integer' }) revision!: number;
  @Field() late!: boolean;
  @Field() escalated!: boolean;
  @Optional() due?: string;
  @Optional() title?: string;
  @Optional() patient?: string;
  @Optional() owner?: string;
  @Optional() original?: string;
  @Optional() originalId?: string;
  @Optional() fallbackId?: string;
  @Optional() recipient?: string;
  @Optional() until?: string;
  @Optional() respondBy?: string;
  @Optional() route?: string;
  @Optional({ enum: [...alerts] }) alert?: (typeof alerts)[number];
  @Optional() canReturn?: boolean;
  @Optional({ type: [RoutingEvent] }) events?: RoutingEvent[];
}
export class ActionBoard {
  @Field({ type: [CareAction] }) items!: CareAction[];
  @Field({ type: [Person] }) clinicians!: Person[];
  @Field({ type: 'integer' }) total!: number;
  @Field({ type: 'integer' }) overdue!: number;
  @Field({ type: 'integer' }) unowned!: number;
  @Field({ type: 'integer' }) recalls!: number;
}

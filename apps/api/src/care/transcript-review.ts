import { BadRequestException, ConflictException } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import type { Turn } from '../video/scribe';

const supplied = (_: unknown, value: unknown) => value !== undefined;

export class TurnCorrection {
  @ApiProperty({
    minimum: 0,
    maximum: 239,
    description: 'Zero-based index within the selected range.',
  })
  @IsInt()
  @Min(0)
  @Max(239)
  index!: number;
  @ApiPropertyOptional({ maxLength: 1024 })
  @ValidateIf(supplied)
  @IsString()
  @MaxLength(1024)
  text?: string;
  @ApiPropertyOptional({ enum: ['patient', 'practitioner'] })
  @ValidateIf(supplied)
  @IsIn(['patient', 'practitioner'])
  role?: 'patient' | 'practitioner';
  @ApiPropertyOptional()
  @ValidateIf(supplied)
  @IsBoolean()
  exclude?: boolean;
}

export class TranscriptReview {
  @ApiProperty({
    minimum: 0,
    description: 'Absolute zero-based position of the first selected final in this arrival.',
  })
  @IsInt()
  @Min(0)
  @Max(2147483647)
  start!: number;
  @ApiProperty({ minimum: 1, maximum: 240 })
  @IsInt()
  @Min(1)
  @Max(240)
  count!: number;
  @ApiProperty({ type: [TurnCorrection], maxItems: 240 })
  @IsArray()
  @ArrayMaxSize(240)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => TurnCorrection)
  changes!: TurnCorrection[];
}

// The clinician can annotate an existing final only. Never replace microphone
// provenance or mutate the speech snapshot used by another reader.
export function reviewedTurns(
  turns: Turn[],
  offset: number | undefined,
  review?: TranscriptReview,
) {
  if (!review) return turns;
  if (
    offset === undefined ||
    review.start < offset ||
    review.start + review.count > offset + turns.length
  )
    throw new ConflictException('Refresh the transcript before drafting');
  const selected = turns.slice(review.start - offset, review.start - offset + review.count);
  const changes = new Map<number, TurnCorrection>();
  for (const c of review.changes) {
    if (
      c.index >= selected.length ||
      changes.has(c.index) ||
      (c.exclude && (c.text !== undefined || c.role !== undefined)) ||
      (c.text !== undefined && !c.text.trim())
    )
      throw new BadRequestException('Invalid transcript correction');
    changes.set(c.index, c);
  }
  const result = selected.flatMap((turn, i) => {
    const change = changes.get(i);
    if (!change) return [turn];
    if (change.exclude) return [];
    return [
      {
        ...turn,
        ...(change.role ? { reviewedRole: change.role } : {}),
        ...(change.text !== undefined
          ? { originalText: turn.text, text: change.text.trim() }
          : {}),
      },
    ];
  });
  if (!result.length) throw new BadRequestException('Select at least one final statement');
  return result;
}

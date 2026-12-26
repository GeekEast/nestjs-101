import { Controller, Get, Query } from '@nestjs/common';
import { IQueryHandler, QueryBus, QueryHandler } from '@nestjs/cqrs';
import { ApiOkResponse, ApiPropertyOptional, ApiProperty, ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { Current, Roles } from '../access/access';
import type { Actor } from '../appointments/domain';
import { Page } from '../dto';
import { sampleClinicians } from '../db/sample-schedule';

import { TermsView } from '../terms-view';
class VisitRecord {
  @ApiPropertyOptional() terms?: TermsView;
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) doctorId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() startsAt!: Date;
  @ApiProperty() completedAt!: Date;
  @ApiProperty({ enum: ['completed'] }) status!: 'completed';
}
class ListVisits {
  constructor(
    readonly actor: Actor,
    readonly page: Page,
  ) {}
}

@QueryHandler(ListVisits)
export class VisitHistory implements IQueryHandler<ListVisits> {
  constructor(private readonly db: DataSource) {}
  async execute({ actor, page }: ListVisits): Promise<VisitRecord[]> {
    const patient = actor.role === 'patient';
    // The visit and its final fact commit together. Keep clinical text out of
    // the list and authorize the audited chart read separately on expansion.
    const rows: (VisitRecord & { handle: string })[] = await this.db.query(
      `
      SELECT a.id,a."doctorId",a."startsAt",a.status,a.terms,m.name,m.handle,
        (f.payload->>'at')::timestamptz AS "completedAt"
      FROM appointments a
      JOIN facts f ON f.clinic=a.clinic AND f.appointment_id=a.id AND f.version=a.version
      JOIN members m ON m.clinic=a.clinic AND m.id=a."${patient ? 'doctorId' : 'patientId'}"
      WHERE a.clinic=$1 AND a."${patient ? 'patientId' : 'doctorId'}"=$2 AND a.status='completed'
      ORDER BY "completedAt" DESC,a.id DESC
      LIMIT $3 OFFSET $4
    `,
      [actor.clinic, actor.id, page.limit, page.offset],
    );
    return rows.map(({ handle, terms, ...row }) => ({
      ...(terms ? { terms } : {}),
      ...row,
      name: patient ? (sampleClinicians.get(handle)?.name ?? row.name) : row.name,
    }));
  }
}

@ApiTags('Visit history')
@Controller('visits')
export class VisitHistoryController {
  constructor(private readonly queries: QueryBus) {}
  @Get()
  @Roles('patient', 'practitioner')
  @ApiOkResponse({ type: [VisitRecord] })
  list(@Current() actor: Actor, @Query() page: Page) {
    return this.queries.execute(new ListVisits(actor, page));
  }
}

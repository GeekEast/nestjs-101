import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ApiProperty, getSchemaPath } from '@nestjs/swagger';
import { createHash } from 'node:crypto';
import type { BookingTerms, Clinic } from '@careflow/contracts';
import { DataSource, type EntityManager } from 'typeorm';

import type { Actor } from './appointments/domain';

class Organization {
  @ApiProperty({ enum: ['north', 'south'] }) id!: Exclude<Clinic, 'sandbox'>;
  @ApiProperty() name!: string;
  @ApiProperty() defaultTimeZone!: string;
}

export class CareLocation {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() address!: string;
  @ApiProperty() timeZone!: string;
}

class QuotedOption {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({
    description: 'Review token for the current service, mode, location and AUD fee.',
  })
  quote!: string;
}
export class RemoteOption extends QuotedOption {
  @ApiProperty({ enum: ['video', 'phone'] }) mode!: 'video' | 'phone';
}

export class InPersonOption extends QuotedOption {
  @ApiProperty({ enum: ['in_person'] }) mode!: 'in_person';
  @ApiProperty() location!: CareLocation;
}

type ServiceOption = RemoteOption | InPersonOption;
export type ConsultationMode = ServiceOption['mode'];

class HealthcareService {
  @ApiProperty({ type: 'integer', minimum: 1 }) feeCents!: number;
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: 'integer', enum: [30] }) durationMinutes!: 30;
  @ApiProperty({
    type: 'array',
    items: {
      oneOf: [RemoteOption, InPersonOption].map((type) => ({ $ref: getSchemaPath(type) })),
    },
    description: 'Supported modes and sites only. Availability belongs to scheduling.',
  })
  options!: ServiceOption[];
}

export class CareCatalogue {
  @ApiProperty() organization!: Organization;
  @ApiProperty({ type: [HealthcareService] }) services!: HealthcareService[];
}

export function termsFor(service: HealthcareService, option: ServiceOption): BookingTerms {
  return {
    serviceId: service.id,
    serviceName: service.name,
    durationMinutes: service.durationMinutes,
    optionId: option.id,
    mode: option.mode,
    ...(option.mode === 'in_person' ? { location: option.location } : {}),
    cents: service.feeCents,
    currency: 'AUD',
  };
}

@Injectable()
export class Catalogue {
  constructor(private readonly db: DataSource) {}

  read(actor: Actor) {
    return readCatalogue(this.db.manager, actor.clinic);
  }
}

export async function readCatalogue(tx: EntityManager, clinic: Clinic): Promise<CareCatalogue> {
  // One snapshot. A service without any active options disappears, but an
  // organization with an empty catalogue still has a valid identity.
  const [catalogue] = await tx.query<CareCatalogue[]>(
    `
      WITH available AS (
        SELECT o.clinic, o.service_id, jsonb_agg(
          CASE WHEN o.mode='in_person' THEN jsonb_build_object(
            'id',o.id,'mode', o.mode, 'location', jsonb_build_object(
              'id', l.id, 'name', l.name, 'address', l.address, 'timeZone', l.time_zone))
          ELSE jsonb_build_object('id',o.id,'mode', o.mode) END
          ORDER BY CASE o.mode WHEN 'video' THEN 1 WHEN 'phone' THEN 2 ELSE 3 END, l.name, l.id
        ) AS options
        FROM service_options o
        LEFT JOIN locations l ON l.clinic=o.clinic AND l.id=o.location_id
        WHERE o.clinic=$1 AND (o.location_id IS NULL OR l.active)
        GROUP BY o.clinic, o.service_id
      )
      SELECT jsonb_build_object('id', org.clinic, 'name', org.name,
        'defaultTimeZone', org.default_time_zone) AS organization,
        COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id', s.id, 'name', s.name, 'feeCents',s.fee_cents,'durationMinutes', s.duration_minutes, 'options', a.options
          ) ORDER BY s.name, s.id)
          FROM healthcare_services s JOIN available a ON a.clinic=s.clinic AND a.service_id=s.id
          WHERE s.clinic=org.clinic AND s.active
        ), '[]'::jsonb) AS services
      FROM organizations org WHERE org.clinic=$1
    `,
    [clinic],
  );
  if (!catalogue) throw new ServiceUnavailableException('Care catalogue unavailable');
  for (const service of catalogue.services) {
    for (const option of service.options) {
      // Compare what the patient reviewed. Always resolve actual terms server-side.
      option.quote = createHash('sha256')
        .update(JSON.stringify(termsFor(service, option)))
        .digest('hex');
    }
  }
  return catalogue;
}

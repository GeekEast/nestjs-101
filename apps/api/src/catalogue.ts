import { Controller, Get, Injectable, ServiceUnavailableException } from '@nestjs/common';
import {
  ApiExtraModels,
  ApiOkResponse,
  ApiProperty,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { Clinic } from '@careflow/contracts';
import { DataSource } from 'typeorm';
import { Current, Roles } from './access/access';
import type { Actor } from './appointments/domain';

class Organization {
  @ApiProperty({ enum: ['north', 'south'] }) id!: Exclude<Clinic, 'sandbox'>;
  @ApiProperty() name!: string;
  @ApiProperty() defaultTimeZone!: string;
}

class CareLocation {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() address!: string;
  @ApiProperty() timeZone!: string;
}

class RemoteOption {
  @ApiProperty({ enum: ['video', 'phone'] }) mode!: 'video' | 'phone';
}

class InPersonOption {
  @ApiProperty({ enum: ['in_person'] }) mode!: 'in_person';
  @ApiProperty() location!: CareLocation;
}

type ServiceOption = RemoteOption | InPersonOption;
export type ConsultationMode = ServiceOption['mode'];

class HealthcareService {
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

class CareCatalogue {
  @ApiProperty() organization!: Organization;
  @ApiProperty({ type: [HealthcareService] }) services!: HealthcareService[];
}

@Injectable()
export class Catalogue {
  constructor(private readonly db: DataSource) {}

  async read(actor: Actor): Promise<CareCatalogue> {
    // One snapshot. A service without any active options disappears, but an
    // organization with an empty catalogue still has a valid identity.
    const [catalogue] = await this.db.query<CareCatalogue[]>(
      `
      WITH available AS (
        SELECT o.clinic, o.service_id, jsonb_agg(
          CASE WHEN o.mode='in_person' THEN jsonb_build_object(
            'mode', o.mode, 'location', jsonb_build_object(
              'id', l.id, 'name', l.name, 'address', l.address, 'timeZone', l.time_zone))
          ELSE jsonb_build_object('mode', o.mode) END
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
            'id', s.id, 'name', s.name, 'durationMinutes', s.duration_minutes, 'options', a.options
          ) ORDER BY s.name, s.id)
          FROM healthcare_services s JOIN available a ON a.clinic=s.clinic AND a.service_id=s.id
          WHERE s.clinic=org.clinic AND s.active
        ), '[]'::jsonb) AS services
      FROM organizations org WHERE org.clinic=$1
    `,
      [actor.clinic],
    );
    if (!catalogue) throw new ServiceUnavailableException('Care catalogue unavailable');
    return catalogue;
  }
}

@ApiTags('Service catalogue')
@ApiExtraModels(RemoteOption, InPersonOption)
@Controller('care-catalogue')
export class CatalogueController {
  constructor(private readonly catalogue: Catalogue) {}

  @Get()
  @Roles('patient', 'practitioner')
  @ApiOkResponse({ type: CareCatalogue })
  list(@Current() actor: Actor) {
    return this.catalogue.read(actor);
  }
}

import { Controller, Get } from '@nestjs/common';
import { ApiTags, ApiExtraModels, ApiOkResponse } from '@nestjs/swagger';
import { Current, Roles } from './access/access';
import type { Actor } from './appointments/domain';
import { Catalogue, RemoteOption, InPersonOption, CareCatalogue } from './catalogue';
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

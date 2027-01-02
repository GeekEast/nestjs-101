import {
  Body,
  Controller,
  Get,
  Post,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Query,
  UseInterceptors,
  UploadedFile,
  StreamableFile,
  Header,
  Inject,
  Injectable,
  NotFoundException,
  UseGuards,
  type CanActivate,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiTags,
  ApiOkResponse,
  ApiNoContentResponse,
  ApiConsumes,
  ApiBody,
  ApiProduces,
} from '@nestjs/swagger';
import { Current, Roles } from '../access/access';
import type { Actor } from '../appointments/domain';
import { SETTINGS, type Settings } from '../settings';
import {
  SubmitFile,
  ListFiles,
  DownloadFile,
  DecideFile,
  limit,
  type Upload,
} from './application';
import { FileView, FilePage, FileDecisionInput } from './views';

@Injectable()
class VisitFilesEnabled implements CanActivate {
  constructor(@Inject(SETTINGS) private config: Settings) {}
  canActivate() {
    if (!this.config.clinicalFiles) throw new NotFoundException();
    return true;
  }
}
@ApiTags('Continuity')
@Controller('clinical-files')
@UseGuards(VisitFilesEnabled)
export class ClinicalFilesController {
  constructor(
    private commands: CommandBus,
    private queries: QueryBus,
  ) {}
  @Get()
  @Roles('patient', 'practitioner')
  @ApiOkResponse({ type: [FileView] })
  @Header('Cache-Control', 'private, no-store')
  list(@Current() a: Actor, @Query() page: FilePage) {
    return this.queries.execute(new ListFiles(a, page.offset ?? 0));
  }
  @Post(':visit/:id')
  @Roles('patient', 'practitioner')
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', { limits: { files: 1, fields: 0, parts: 2, fileSize: limit + 1 } }),
  )
  async upload(
    @Current() a: Actor,
    @Param('visit', ParseUUIDPipe) visit: string,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: Upload,
  ) {
    await this.commands.execute(new SubmitFile(a, visit, id, file));
  }
  @Post(':id')
  @Roles('patient', 'practitioner')
  @HttpCode(204)
  @ApiNoContentResponse()
  async decide(
    @Current() a: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: FileDecisionInput,
  ) {
    await this.commands.execute(new DecideFile(a, id, input));
  }
  @Get(':id')
  @Roles('patient', 'practitioner')
  @ApiProduces('application/octet-stream')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', "default-src 'none'; sandbox")
  async download(@Current() a: Actor, @Param('id', ParseUUIDPipe) id: string) {
    const file = await this.queries.execute<DownloadFile, { format: string; bytes: Buffer }>(
      new DownloadFile(a, id),
    );
    return new StreamableFile(file.bytes, {
      type: 'application/octet-stream',
      disposition: 'attachment; filename="report.' + file.format + '"',
    });
  }
}

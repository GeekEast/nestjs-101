import { CommandBus, CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { IsString, Matches, MaxLength, IsIn, ValidateIf } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { DataSource, QueryFailedError } from 'typeorm';
import { Current, Needs, Roles, portalRole, SessionRequest } from '../access/access';
import type { Actor } from '../appointments/domain';
import { audit } from '../db/audit';
import { systemTemplates, library, scenarios, rehearse } from './template-library';
import { personalTemplate, policies } from './note-templates';

const label = /^[\p{L}\p{N}\p{M} .,'’&()/+:-]+$/u;

class TemplateDefinition {
  @ApiProperty({ maxLength: 60 }) @IsString() @MaxLength(60) @Matches(label) title!: string;
  @ApiProperty({
    maxLength: 20000,
    description: 'Reusable text with optional [drafting hints].',
  })
  @IsString()
  @MaxLength(20000)
  body!: string;
  @ApiPropertyOptional({ maxLength: 1000 })
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  @MaxLength(1000)
  globalInstructions?: string;
  @ApiPropertyOptional({ enum: [...policies] })
  @ValidateIf((_, v) => v !== undefined)
  @IsIn(policies)
  missing?: (typeof policies)[number];
}
class LibraryTemplate extends TemplateDefinition {
  @ApiProperty() id!: string;
}
export const templateIdPattern =
  /^(?:(?:soap|general|follow-up|mental-health|psychology)-v1|[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/;
class TemplateDefault {
  @ApiProperty({ example: 'soap-v1' })
  @Matches(templateIdPattern)
  templateId!: string;
}
class SampleRequest extends TemplateDefinition {
  @ApiProperty({ enum: [...scenarios] }) @IsIn(scenarios) session!: (typeof scenarios)[number];
}
class SampleResult {
  @ApiProperty() content!: string;
  @ApiProperty({ type: [String] }) transcript!: string[];
  @ApiProperty() missingCount!: number;
}
function parse(body: TemplateDefinition) {
  try {
    return personalTemplate({ ...body, id: '' });
  } catch {
    throw new BadRequestException('Check your template and instructions');
  }
}
class PersonalTemplate extends TemplateDefinition {
  @ApiProperty({
    format: 'uuid',
    description: 'Opaque revision identifier. Replaced on every edit.',
  })
  id!: string;
  @ApiProperty({ type: 'integer', minimum: 1 }) revision!: number;
}

const fields =
  'version_id AS id, revision, title, body,global_instructions AS "globalInstructions",missing';
function normalize(value: string) {
  const text = value.trim().replace(/ +/g, ' ');
  if (!/[\p{L}\p{N}]/u.test(text)) throw new BadRequestException('Enter a label');
  return text;
}
@Injectable()
export class PersonalTemplates {
  constructor(private readonly db: DataSource) {}
  list(actor: Actor): Promise<PersonalTemplate[]> {
    return this.db.query(
      `SELECT ${fields} FROM note_templates WHERE clinic=$1 AND owner_id=$2 ORDER BY lower(title)`,
      [actor.clinic, actor.id],
    );
  }
  async preferred(actor: Actor): Promise<string> {
    const [row] = await this.db.query(
      `SELECT d.system_id, t.version_id FROM note_template_defaults d
       LEFT JOIN note_templates t USING (clinic,owner_id,template_id)
       WHERE d.clinic=$1 AND d.owner_id=$2`,
      [actor.clinic, actor.id],
    );
    return (
      row?.version_id ?? systemTemplates.find((t) => t.id === row?.system_id)?.id ?? 'soap-v1'
    );
  }

  async setDefault(actor: Actor, id: string) {
    await this.db.transaction(async (tx) => {
      const system = systemTemplates.some((t) => t.id === id);
      let target = null;
      if (!system) {
        // Lock the submitted revision through the write, then follow its stable ID on edits.
        const [row] = await tx.query(
          'SELECT template_id FROM note_templates WHERE clinic=$1 AND owner_id=$2 AND version_id=$3 FOR UPDATE',
          [actor.clinic, actor.id, id],
        );
        if (!row) throw new NotFoundException('Template changed or unavailable');
        target = row.template_id;
      }
      await tx.query(
        `INSERT INTO note_template_defaults (clinic,owner_id,system_id,template_id)
        VALUES ($1,$2,$3,$4) ON CONFLICT (clinic,owner_id) DO UPDATE
        SET system_id=excluded.system_id,template_id=excluded.template_id`,
        [actor.clinic, actor.id, system ? id : null, target],
      );
      await audit(tx, actor, 'template.default', actor.id);
    });
  }

  async resolve(actor: Actor, id: string) {
    const system = systemTemplates.find((t) => t.id === id);
    if (system) return system;
    const [row]: PersonalTemplate[] = await this.db.query(
      `SELECT ${fields} FROM note_templates WHERE clinic=$1 AND owner_id=$2 AND version_id=$3`,
      [actor.clinic, actor.id, id],
    );
    if (!row) throw new ConflictException('Refresh the template selection');
    return personalTemplate(row);
  }
  async save(actor: Actor, body: TemplateDefinition, id?: string): Promise<PersonalTemplate> {
    const title = normalize(body.title);
    const source = body.body.replace(/\r\n?/g, '\n').trim();
    if (title.toLowerCase() === 'soap') throw new BadRequestException('Use a personal name');
    parse(body);
    try {
      return await this.db.transaction(async (tx) => {
        const values = [
          actor.clinic,
          actor.id,
          randomUUID(),
          title,
          source,
          id ?? randomUUID(),
          body.globalInstructions?.trim() ?? '',
          body.missing ?? 'document',
        ];
        const [row] = await tx.query(
          `WITH saved AS (${
            id
              ? 'UPDATE note_templates SET version_id=$3,title=$4,body=$5,global_instructions=$7,missing=$8,revision=revision+1 WHERE clinic=$1 AND owner_id=$2 AND version_id=$6'
              : 'INSERT INTO note_templates(clinic,owner_id,version_id,title,body,template_id,revision,global_instructions,missing) VALUES ($1,$2,$3,$4,$5,$6,1,$7,$8)'
          }
 RETURNING template_id,${fields}) SELECT * FROM saved`,
          values,
        );
        if (!row) throw new NotFoundException('Template changed or unavailable');
        const { template_id: target, ...result } = row;
        await audit(tx, actor, id ? 'template.update' : 'template.create', target);
        return result;
      });
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        error.driverError.constraint === 'personal_template_title'
      )
        throw new ConflictException('Template name already in use');
      throw error;
    }
  }
  remove(actor: Actor, id: string) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.query(
        'WITH removed AS (DELETE FROM note_templates WHERE clinic=$1 AND owner_id=$2 AND version_id=$3 RETURNING template_id) SELECT * FROM removed',
        [actor.clinic, actor.id, id],
      );
      if (!row) throw new NotFoundException('Template changed or unavailable');
      await audit(tx, actor, 'template.delete', row.template_id);
    });
  }
}

@ApiTags('Note templates')
@ApiCookieAuth()
@Controller('note-templates')
export class TemplatesController {
  constructor(
    private readonly commands: CommandBus,
    private readonly templates: PersonalTemplates,
  ) {}
  private clinician(req: SessionRequest, actor: Actor) {
    if (
      !req.currentSession ||
      portalRole(req) !== 'practitioner' ||
      actor.role !== 'practitioner' ||
      !actor.claims.includes('consult')
    )
      throw new UnauthorizedException();
    return actor;
  }
  @Get('library')
  @Roles('practitioner')
  @Needs('consult')
  @ApiOkResponse({ type: [LibraryTemplate] })
  system(@Current() actor: Actor, @Req() req: SessionRequest) {
    this.clinician(req, actor);
    return library;
  }
  @Post('sample')
  @HttpCode(200)
  @Roles('practitioner')
  @Needs('consult')
  @ApiOkResponse({ type: SampleResult })
  sample(@Current() actor: Actor, @Req() req: SessionRequest, @Body() body: SampleRequest) {
    this.clinician(req, actor);
    return rehearse(parse(body), body.session);
  }
  @Get()
  @Roles('practitioner')
  @Needs('consult')
  @ApiOkResponse({ type: [PersonalTemplate] })
  list(@Current() actor: Actor, @Req() req: SessionRequest) {
    return this.templates.list(this.clinician(req, actor));
  }
  @Post()
  @Roles('practitioner')
  @Needs('consult')
  @ApiCreatedResponse({ type: PersonalTemplate })
  create(
    @Current() actor: Actor,
    @Req() req: SessionRequest,
    @Body() body: TemplateDefinition,
  ) {
    return this.commands.execute(new SaveTemplate(this.clinician(req, actor), body));
  }
  @Get('default')
  @Roles('practitioner')
  @Needs('consult')
  @ApiOkResponse({ type: TemplateDefault })
  async preferred(@Current() actor: Actor, @Req() req: SessionRequest) {
    return { templateId: await this.templates.preferred(this.clinician(req, actor)) };
  }
  @Put('default')
  @HttpCode(204)
  @Roles('practitioner')
  @Needs('consult')
  @ApiNoContentResponse({ description: 'Default saved for this clinician at this clinic.' })
  setDefault(
    @Current() actor: Actor,
    @Req() req: SessionRequest,
    @Body() body: TemplateDefault,
  ) {
    return this.commands.execute(
      new SetDefaultTemplate(this.clinician(req, actor), body.templateId),
    );
  }
  @Put(':id')
  @Roles('practitioner')
  @Needs('consult')
  @ApiOkResponse({ type: PersonalTemplate })
  update(
    @Current() actor: Actor,
    @Req() req: SessionRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: TemplateDefinition,
  ) {
    return this.commands.execute(new SaveTemplate(this.clinician(req, actor), body, id));
  }
  @Delete(':id')
  @HttpCode(204)
  @Roles('practitioner')
  @Needs('consult')
  @ApiNoContentResponse({
    description: 'Personal template removed. Saved notes are unchanged.',
  })
  remove(
    @Current() actor: Actor,
    @Req() req: SessionRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.commands.execute(new RemoveTemplate(this.clinician(req, actor), id));
  }
}

export class SaveTemplate {
  constructor(
    readonly actor: Actor,
    readonly body: TemplateDefinition,
    readonly id?: string,
  ) {}
}
@CommandHandler(SaveTemplate)
export class SaveTemplateHandler implements ICommandHandler<SaveTemplate> {
  constructor(private readonly templates: PersonalTemplates) {}
  execute({ actor, body, id }: SaveTemplate) {
    return this.templates.save(actor, body, id);
  }
}

export class SetDefaultTemplate {
  constructor(
    readonly actor: Actor,
    readonly templateId: string,
  ) {}
}
@CommandHandler(SetDefaultTemplate)
export class SetDefaultTemplateHandler implements ICommandHandler<SetDefaultTemplate> {
  constructor(private readonly templates: PersonalTemplates) {}
  execute({ actor, templateId }: SetDefaultTemplate) {
    return this.templates.setDefault(actor, templateId);
  }
}

export class RemoveTemplate {
  constructor(
    readonly actor: Actor,
    readonly id: string,
  ) {}
}
@CommandHandler(RemoveTemplate)
export class RemoveTemplateHandler implements ICommandHandler<RemoveTemplate> {
  constructor(private readonly templates: PersonalTemplates) {}
  execute({ actor, id }: RemoveTemplate) {
    return this.templates.remove(actor, id);
  }
}
export const templateHandlers = [
  SaveTemplateHandler,
  SetDefaultTemplateHandler,
  RemoveTemplateHandler,
];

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
  ApiTags,
} from '@nestjs/swagger';
import { IsString, Matches, MaxLength } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { DataSource, QueryFailedError } from 'typeorm';
import { Current, Needs, Roles, portalRole, SessionRequest } from '../access/access';
import type { Actor } from '../appointments/domain';
import { audit } from '../db/audit';
import { personalTemplate, soap } from './note-templates';

const label = /^[\p{L}\p{N}\p{M} .,'’&()/+:-]+$/u;

class TemplateDefinition {
  @ApiProperty({ maxLength: 60 }) @IsString() @MaxLength(60) @Matches(label) title!: string;
  @ApiProperty({
    maxLength: 2000,
    description: 'Reusable text with optional [drafting hints].',
  })
  @IsString()
  @MaxLength(2000)
  body!: string;
}
class PersonalTemplate extends TemplateDefinition {
  @ApiProperty({
    format: 'uuid',
    description: 'Opaque revision identifier. Replaced on every edit.',
  })
  id!: string;
  @ApiProperty({ type: 'integer', minimum: 1 }) revision!: number;
}

const fields = 'version_id AS id, revision, title, body';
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
  async resolve(actor: Actor, id: string) {
    if (id === soap.id) return soap;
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
    try {
      personalTemplate({ id: '', title, body: source });
    } catch {
      throw new BadRequestException('Check your template and bracketed instructions');
    }
    try {
      return await this.db.transaction(async (tx) => {
        const values = [
          actor.clinic,
          actor.id,
          randomUUID(),
          title,
          source,
          id ?? randomUUID(),
        ];
        const [row] = await tx.query(
          `WITH saved AS (${
            id
              ? 'UPDATE note_templates SET version_id=$3,title=$4,body=$5,revision=revision+1 WHERE clinic=$1 AND owner_id=$2 AND version_id=$6'
              : 'INSERT INTO note_templates(clinic,owner_id,version_id,title,body,template_id,revision) VALUES ($1,$2,$3,$4,$5,$6,1)'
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
  constructor(private readonly templates: PersonalTemplates) {}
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
    return this.templates.save(this.clinician(req, actor), body);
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
    return this.templates.save(this.clinician(req, actor), body, id);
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
    return this.templates.remove(this.clinician(req, actor), id);
  }
}

import { Workspaces, Registration, WorkspaceChoice, AccountProfile } from './workspaces';
import { CareCatalogue, RemoteOption, InPersonOption } from '../catalogue';
import { LocalRegistration } from './access';
import {
  Body,
  Controller,
  Delete,
  Get,
  ForbiddenException,
  UnauthorizedException,
  HttpCode,
  Post,
  Req,
  Res,
  Inject,
} from '@nestjs/common';
import { SETTINGS, Settings } from '../settings';
import {
  ApiProperty,
  ApiAcceptedResponse,
  ApiExtraModels,
  ApiNoContentResponse,
  ApiPropertyOptional,
  ApiTags,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiCookieAuth,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';
import { Request, Response } from 'express';
import {
  Public,
  digest,
  sid,
  Identity,
  Site,
  portalAllows,
  SessionInfo,
  portalRole,
  sessionName,
  type SessionRequest,
} from './access';
import type { Clinic } from '@careflow/contracts';

class IdentityView {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: ['north', 'south'] }) clinic!: 'north' | 'south';
  @ApiProperty({ enum: ['patient', 'practitioner', 'receptionist', 'admin'] }) role!: string;
}
class LoginView extends IdentityView {
  @ApiProperty({ type: [String] }) claims!: string[];
}
class SessionView extends IdentityView {
  @ApiPropertyOptional() clinicalFiles?: boolean;
  @ApiPropertyOptional() waitlist?: boolean;
  @ApiPropertyOptional({ enum: ['north', 'south'], isArray: true }) workplaces?: string[];
  @ApiPropertyOptional() notifications?: boolean;
  @ApiProperty() name!: string;
  @ApiProperty() handle!: string;
  @ApiProperty({ type: String, format: 'date-time' }) expiresAt!: Date;
}

class Credentials {
  @ApiProperty({ example: 'doctor' }) @IsString() @Length(1, 64) handle!: string;
  @ApiProperty({ format: 'password' }) @IsString() @Length(1, 128) password!: string;
}

@ApiTags('Identity')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly identity: Identity,
    private readonly workspaces: Workspaces,
    @Inject(SETTINGS) private readonly config: Settings,
  ) {}
  private async login(req: Request, clinic: Clinic, body: Credentials) {
    const required = portalRole(req);
    const actor = await this.identity.login(clinic, body.handle, body.password);
    if (!portalAllows(required, actor.role)) throw new ForbiddenException();
    return actor;
  }
  @Post('token')
  @Public()
  async token(@Req() req: Request, @Site() clinic: Clinic, @Body() body: Credentials) {
    if (portalRole(req) === 'support') throw new ForbiddenException();
    const actor = await this.login(req, clinic, body);
    const { id, role, claims } = actor;
    return { token: this.identity.token(actor), actor: { id, clinic, role, claims } };
  }
  @Get('session')
  @SessionInfo()
  @ApiCookieAuth('cookie')
  @ApiOkResponse({ type: SessionView })
  @ApiUnauthorizedResponse({ description: 'An active browser session is required.' })
  @ApiAcceptedResponse({ type: AccountProfile })
  async current(@Req() req: SessionRequest, @Res({ passthrough: true }) res: Response) {
    if (req.profile) {
      res.status(202);
      return req.profile;
    }
    // A valid bearer token alone does not establish a browser session.
    if (!req.currentSession) throw new UnauthorizedException();
    const workplaces = await this.workspaces.available(req);
    return {
      ...req.currentSession,
      ...(this.config.care && { waitlist: true }),
      ...(this.config.clinicalFiles &&
        ['patient', 'practitioner'].includes(req.currentSession.role) && {
          clinicalFiles: true,
        }),
      ...(workplaces && { workplaces }),
      ...(this.config.notifications &&
        req.currentSession.role === 'patient' && { notifications: true }),
    };
  }

  @Public()
  @LocalRegistration()
  @Post('register')
  @ApiNoContentResponse()
  @HttpCode(204)
  async register(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() input: Registration,
  ) {
    this.workspaces.cookie(req, res, await this.workspaces.register(req, input));
  }
  @Get('services')
  @SessionInfo()
  @ApiExtraModels(InPersonOption, RemoteOption)
  @ApiOkResponse({ type: [CareCatalogue] })
  services(@Req() req: SessionRequest) {
    return this.workspaces.choices(req);
  }
  @Post('workspace')
  @SessionInfo()
  @ApiNoContentResponse()
  @HttpCode(204)
  async switch(
    @Req() req: SessionRequest,
    @Res({ passthrough: true }) res: Response,
    @Body() input: WorkspaceChoice,
  ) {
    const { token, expiresAt } = await this.workspaces.switch(req, input);
    this.workspaces.cookie(req, res, token, expiresAt);
  }
  @Post('session')
  @ApiAcceptedResponse({ description: 'Signed in before the first service selection.' })
  @ApiCreatedResponse({ type: LoginView })
  @Public()
  async session(
    @Req() req: Request,
    @Site() clinic: Clinic,
    @Body() body: Credentials,
    @Res({ passthrough: true }) res: Response,
  ) {
    const account =
      portalRole(req) && this.config.care && !req.header('x-clinic')
        ? await this.workspaces.password(req, body.handle, body.password)
        : undefined;
    if (account?.token) {
      this.workspaces.cookie(req, res, account.token);
      res.status(202);
      return;
    }
    const actor = account?.actor ?? (await this.login(req, clinic, body));
    const previous = sid(req, this.config);
    res.cookie(
      sessionName(req, this.config),
      await this.identity.session(actor, previous && digest(previous)),
      {
        secure: this.config.lab === 'cloud',
        httpOnly: true,
        sameSite: 'strict',
        maxAge: 900000,
      },
    );
    return { id: actor.id, clinic: actor.clinic, role: actor.role, claims: actor.claims };
  }
  @Delete('session')
  @Public()
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.identity.logout(req);
    res.clearCookie(sessionName(req, this.config), { secure: this.config.lab === 'cloud' });
  }
}

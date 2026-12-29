import {
  Controller,
  Body,
  Query,
  HttpCode,
  Redirect,
  Get,
  Post,
  Inject,
  Req,
  Res,
  UnauthorizedException,
  ForbiddenException,
  BadGatewayException,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import {
  ApiCreatedResponse,
  ApiTags,
  ApiResponse,
  ApiQuery,
  ApiProperty,
  ApiNoContentResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { DataSource } from 'typeorm';
import type { Clinic } from '@careflow/contracts';
import * as oidc from 'openid-client';
import {
  Identity,
  Public,
  Site,
  digest,
  googlePatientSubject,
  portalAllows,
  portalRole,
  sessionName,
  sid,
} from './access';
import type { Actor } from '../appointments/domain';
import { SETTINGS, Settings, portalOrigin } from '../settings';

class PatientSetup {
  @ApiProperty({ format: 'uuid' }) @IsUUID('4') flow!: string;
  @ApiProperty({ maxLength: 80, example: 'River Demo' })
  @IsString()
  @MaxLength(80)
  @Matches(/\S/)
  name!: string;
}

type Pending = {
  portal: string;
  clinic: Clinic;
  old_digest: string | null;
  nonce: string;
  verifier: string;
};
const path = '/api/auth/oidc/callback';

@ApiTags('Identity')
@Controller('auth/oidc')
export class OidcController {
  private client?: Promise<oidc.Configuration>;
  constructor(
    @Inject(SETTINGS) private readonly config: Settings,
    private readonly db: DataSource,
    private readonly identity: Identity,
  ) {}
  private settings() {
    if (!this.config.oidc) throw new NotFoundException();
    return this.config.oidc;
  }
  private async connection() {
    const { issuer, client, secret } = this.settings();
    try {
      this.client ??= oidc.discovery(
        new URL(issuer),
        client,
        { id_token_signed_response_alg: 'RS256' },
        oidc.ClientSecretPost(secret),
        {
          timeout: 8,
          execute: [
            ...(issuer.startsWith('http:') ? [oidc.allowInsecureRequests] : []),
            oidc.enableNonRepudiationChecks,
          ],
        },
      );
      return await this.client;
    } catch {
      this.client = undefined;
      throw new BadGatewayException();
    }
  }
  private origin(portal: string) {
    return portalOrigin(this.settings().origin, portal);
  }
  private cookie() {
    return this.config.lab === 'cloud' ? '__Host-careflow-login' : 'careflow-login';
  }
  private signupCookie() {
    return this.config.lab === 'cloud' ? '__Host-careflow-setup' : 'careflow-setup';
  }
  private signedIn(req: Request, res: Response, session: string) {
    res.cookie(sessionName(req, this.config), session, {
      httpOnly: true,
      sameSite: 'strict',
      secure: this.config.lab === 'cloud',
      path: '/',
      maxAge: 900000,
    });
  }
  @Public()
  @Post('start')
  @ApiQuery({ name: 'connection', required: false, enum: ['google-oauth2'] })
  @ApiCreatedResponse({
    schema: {
      type: 'object',
      required: ['url'],
      properties: { url: { type: 'string', format: 'uri' } },
    },
  })
  async start(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Site() clinic: Clinic,
    @Query('connection') connection?: string,
  ) {
    const options = this.settings();
    const portal = req.header('x-careflow-portal');
    if (!portal || !portalRole(req)) throw new ForbiddenException();
    const origin = this.origin(portal);
    if (
      req.header('origin') !== origin ||
      (this.config.lab === 'cloud' && req.header('host') !== new URL(origin).host)
    )
      throw new ForbiddenException();
    const googleOnly = portal === 'patient' && options.google;
    if (connection !== undefined && (connection !== 'google-oauth2' || !googleOnly))
      throw new ForbiddenException();
    if (portal === 'patient')
      res.clearCookie(this.signupCookie(), {
        httpOnly: true,
        path: '/',
        sameSite: 'strict',
        secure: this.config.lab === 'cloud',
      });
    const client = await this.connection();
    const verifier = oidc.randomPKCECodeVerifier(),
      nonce = oidc.randomNonce(),
      state = oidc.randomState();
    const challenge = await oidc.calculatePKCECodeChallenge(verifier);
    const browser = oidc.randomState();
    const old = sid(req, this.config);
    const url = oidc.buildAuthorizationUrl(client, {
      redirect_uri: origin + path,
      scope: 'openid',
      ...(googleOnly ? { connection: 'google-oauth2' } : {}),
      response_type: 'code',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      nonce,
      state,
      prompt: 'login',
    });
    await this.db.query('DELETE FROM oidc_pending WHERE expires_at<=now()');
    await this.db.query(
      'INSERT INTO oidc_pending(binding,verifier,nonce,clinic,portal,old_digest) VALUES($1,$2,$3,$4,$5,$6)',
      [
        digest(browser + ':' + state),
        verifier,
        nonce,
        clinic,
        portal,
        old ? digest(old) : null,
      ],
    );
    res.cookie(this.cookie(), browser, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.lab === 'cloud',
      path: '/',
      maxAge: 300000,
    });
    return { url: url.href };
  }
  @Get('callback')
  @Redirect('', 303)
  @Public()
  @ApiResponse({
    status: 303,
    description: 'Return to the bound portal with a fresh application session',
  })
  async callback(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { issuer } = this.settings();
    res.set('Referrer-Policy', 'no-referrer');
    const browser = req.headers.cookie
      ?.split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith(this.cookie() + '='))
      ?.slice(this.cookie().length + 1);
    const state = req.query.state;
    if (!browser || typeof state !== 'string' || !state) throw new UnauthorizedException();
    // One use across replicas, even if the issuer fails after consuming the code.
    const [rows]: [Pending[], number] = await this.db.query(
      'DELETE FROM oidc_pending WHERE binding=$1 AND expires_at>now() RETURNING *',
      [digest(browser + ':' + state)],
    );
    const pending = rows[0];
    if (!pending) throw new UnauthorizedException();
    const { portal, clinic } = pending;
    const origin = this.origin(portal);
    if (this.config.lab === 'cloud' && req.header('host') !== new URL(origin).host)
      throw new ForbiddenException();
    const secure = this.config.lab === 'cloud';
    res.clearCookie(this.cookie(), { httpOnly: true, sameSite: 'lax', secure, path: '/' });
    const url = new URL(origin + path);
    url.search = new URL(req.originalUrl, 'http://localhost').search;
    const client = await this.connection();
    const tokens = await oidc
      .authorizationCodeGrant(client, url, {
        pkceCodeVerifier: pending.verifier,
        expectedState: state,
        expectedNonce: pending.nonce,
        idTokenExpected: true,
      })
      .catch(() => {
        throw new UnauthorizedException();
      });
    const subject = tokens.claims()?.sub;
    if (!subject) throw new UnauthorizedException();
    if (portal === 'patient' && this.settings().google && !googlePatientSubject(subject))
      throw new ForbiddenException();
    const [member]: Actor[] = await this.db.query(
      `SELECT m.id,m.clinic,m.role FROM members m JOIN oidc_members o
     ON m.clinic=o.clinic AND m.id=o.member_id WHERE o.issuer=$1 AND o.subject=$2 AND o.clinic=$3`,
      [issuer, subject, clinic],
    );
    // Use the original server-bound selector. Provider profile attributes never grant roles.
    req.headers['x-careflow-portal'] = portal;
    if (!member && portal === 'patient' && this.settings().signup) {
      const known = await this.db.query(
        'SELECT 1 FROM oidc_members WHERE issuer=$1 AND subject=$2 LIMIT 1',
        [issuer, subject],
      );
      if (known.length) throw new ForbiddenException();
      // The public flow ID distinguishes tabs. Only this browser has the other half.
      const flow = randomUUID(),
        proof = oidc.randomState();
      await this.db.query('DELETE FROM oidc_signup WHERE expires_at<=now()');
      await this.db.query(
        'INSERT INTO oidc_signup(binding,issuer,subject,clinic) VALUES ($1,$2,$3,$4)',
        [digest(proof + ':' + flow), issuer, subject, clinic],
      );
      res.cookie(this.signupCookie(), proof, {
        httpOnly: true,
        secure,
        sameSite: 'strict',
        path: '/',
        maxAge: 300000,
      });
      return { url: origin + '/patient?clinic=' + clinic + '&setup=' + flow };
    }
    if (!member || !portalAllows(portalRole(req), member.role)) throw new ForbiddenException();
    const session = await this.identity.session(
      member,
      pending.old_digest ?? undefined,
      subject,
    );
    this.signedIn(req, res, session);
    return { url: origin + '/' + portal + '?clinic=' + clinic };
  }
  @Public()
  @Post('enroll')
  @HttpCode(204)
  @ApiNoContentResponse({
    description: 'Consume the verified patient setup and issue a clinic session.',
  })
  async enroll(
    @Body() input: PatientSetup,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Site() clinic: Clinic,
  ) {
    const { issuer, origin, signup } = this.settings();
    if (!signup || portalRole(req) !== 'patient' || req.header('origin') !== origin)
      throw new ForbiddenException();
    const name = this.signupCookie();
    const proof = req.headers.cookie
      ?.split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith(name + '='))
      ?.slice(name.length + 1);
    if (!proof) throw new UnauthorizedException();
    const previous = sid(req, this.config);
    const session = await this.db.transaction(async (tx) => {
      const [member]: { id: string; subject: string }[] = await tx.query(
        'SELECT id,subject FROM enroll_patient($1,$2,$3,$4)',
        [digest(proof + ':' + input.flow), issuer, clinic, input.name.trim()],
      );
      if (!member) return;
      return this.identity.session(
        { id: member.id, clinic, role: 'patient' },
        previous && digest(previous),
        member.subject,
        tx,
      );
    });
    if (!session) throw new UnauthorizedException();
    res.clearCookie(name, {
      httpOnly: true,
      secure: this.config.lab === 'cloud',
      sameSite: 'strict',
      path: '/',
    });
    this.signedIn(req, res, session);
  }
}

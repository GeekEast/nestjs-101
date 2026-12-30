import { e2eBinding, e2eConnection } from './dev-e2e';
import { Workspaces } from './workspaces';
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
import { AccountDirectory } from './accounts';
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
  clinic: Clinic | 'account';
  old_digest: string | null;
  nonce: string;
  verifier: string;
};
const path = '/api/auth/oidc/callback';

@ApiTags('Identity')
@Controller('auth/oidc')
export class OidcController {
  private readonly clients = new Map<boolean, Promise<oidc.Configuration>>();
  constructor(
    @Inject(SETTINGS) private readonly config: Settings,
    private readonly db: DataSource,
    private readonly identity: Identity,
    private readonly accounts: AccountDirectory,
    private readonly workspaces: Workspaces,
  ) {}
  private settings() {
    if (!this.config.oidc) throw new NotFoundException();
    return this.config.oidc;
  }
  private async connection(automation = false) {
    const options = this.settings();
    const { issuer } = options;
    const selected = automation ? options.e2e : options;
    if (!selected) throw new ForbiddenException();
    const { client, secret } = selected;
    try {
      const discovery =
        this.clients.get(automation) ??
        oidc.discovery(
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
      this.clients.set(automation, discovery);
      return await discovery;
    } catch {
      this.clients.delete(automation);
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
  @ApiQuery({ name: 'connection', required: false, enum: ['google-oauth2', 'dev-e2e'] })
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
    const automation = connection === 'dev-e2e';
    const googleOnly = portal === 'patient' && options.google && !automation;
    if (
      automation
        ? !options.e2e || !!req.header('x-clinic')
        : connection !== undefined && (connection !== 'google-oauth2' || !googleOnly)
    )
      throw new ForbiddenException();
    if (portal === 'patient')
      res.clearCookie(this.signupCookie(), {
        httpOnly: true,
        path: '/',
        sameSite: 'strict',
        secure: this.config.lab === 'cloud',
      });
    const client = await this.connection(automation);
    const verifier = oidc.randomPKCECodeVerifier(),
      nonce = oidc.randomNonce(),
      // The entire state is bound to the browser by the one-use pending digest.
      state = (automation ? 'e2e.' : '') + oidc.randomState();
    const challenge = await oidc.calculatePKCECodeChallenge(verifier);
    const browser = oidc.randomState();
    const old = sid(req, this.config);
    const url = oidc.buildAuthorizationUrl(client, {
      redirect_uri: origin + path,
      scope: 'openid',
      ...(googleOnly
        ? { connection: 'google-oauth2' }
        : automation
          ? { connection: e2eConnection }
          : {}),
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
        this.config.care && !req.header('x-clinic') ? 'account' : clinic,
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
    const automation = state.startsWith('e2e.');
    const client = await this.connection(automation);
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
    const verified = tokens.claims()?.sub;
    if (!verified || e2eBinding(verified)) throw new UnauthorizedException();
    const subject = automation ? this.settings().e2e?.resolve(portal, verified) : verified;
    if (!subject) throw new ForbiddenException();
    if (
      !automation &&
      portal === 'patient' &&
      this.settings().google &&
      !googlePatientSubject(subject)
    )
      throw new ForbiddenException();
    const account = await this.accounts.hosted(issuer, subject);
    req.headers['x-careflow-portal'] = portal;
    const member =
      clinic === 'account'
        ? account.memberships.find(
            (m) => m.clinic !== 'sandbox' && portalAllows(portalRole(req), m.role),
          )
        : account.at(clinic);
    // Synthetic identities can only enter their existing fixtures, never enroll.
    if (automation && (!member || !this.settings().e2e?.permits(subject, member)))
      throw new ForbiddenException();
    // Use the original server-bound selector. Provider profile attributes never grant roles.
    if (!member && portal === 'patient' && clinic === 'account') {
      const [profile] = await this.db.query(
        'SELECT id FROM patient_accounts WHERE issuer=$1 AND subject=$2',
        [issuer, subject],
      );
      if (profile && this.settings().signup && !account.memberships.length) {
        const token = await this.db.transaction((tx) =>
          this.workspaces.prepare(tx, profile.id, pending.old_digest ?? undefined),
        );
        this.signedIn(req, res, token);
        return { url: origin + '/patient' };
      }
    }
    if (!member && portal === 'patient' && this.settings().signup) {
      if (account.memberships.length) throw new ForbiddenException();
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
      return {
        url:
          origin +
          '/patient?' +
          (clinic === 'account' ? '' : 'clinic=' + clinic + '&') +
          'setup=' +
          flow,
      };
    }
    if (!member || !portalAllows(portalRole(req), member.role)) throw new ForbiddenException();
    const session = await this.identity.session(
      member,
      pending.old_digest ?? undefined,
      subject,
    );
    this.signedIn(req, res, session);
    return { url: origin + '/' + portal + '?clinic=' + member.clinic };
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
      if (this.config.care && !req.header('x-clinic')) {
        const [profile] = await tx.query('SELECT prepare_patient($1,$2,$3) AS id', [
          digest(proof + ':' + input.flow),
          issuer,
          input.name.trim(),
        ]);
        if (profile.id) {
          const [account] = await tx.query('SELECT subject FROM patient_accounts WHERE id=$1', [
            profile.id,
          ]);
          if (this.settings().google && !googlePatientSubject(account.subject))
            throw new ForbiddenException();
          return this.workspaces.prepare(tx, profile.id, previous && digest(previous));
        }
        // In-flight legacy setup links remain bound to their original clinic.
      }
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

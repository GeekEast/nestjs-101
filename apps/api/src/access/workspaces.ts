import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, IsUUID, IsString } from 'class-validator';
import { DataSource, type EntityManager, QueryFailedError } from 'typeorm';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { SETTINGS, Settings } from '../settings';
import { readCatalogue } from '../catalogue';
import { audit } from '../db/audit';
import { PatientInput } from '../dto';
import { e2eBinding } from './dev-e2e';
import { AccountDirectory } from './accounts';
import {
  Identity,
  digest,
  sid,
  portalRole,
  portalAllows,
  sessionName,
  encode,
  type SessionRequest,
} from './access';
import type { Actor } from '../appointments/domain';

type Site = 'north' | 'south';
export class Registration extends PickType(PatientInput, [
  'handle',
  'name',
  'password',
] as const) {}
export class AccountProfile {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, format: 'date-time' }) expiresAt!: Date;
}
export class WorkspaceChoice {
  @ApiProperty({ enum: ['north', 'south'] }) @IsIn(['north', 'south']) clinic!: Site;
  @ApiProperty({ format: 'uuid' }) @IsUUID() from!: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() optionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() quote?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() join?: boolean;
}

@Injectable()
export class Workspaces {
  constructor(
    private readonly db: DataSource,
    private readonly accounts: AccountDirectory,
    private readonly identity: Identity,
    @Inject(SETTINGS) private readonly config: Settings,
  ) {}
  private key(req: Request) {
    const cookie = sid(req, this.config);
    if (!cookie || !portalRole(req) || req.header('authorization'))
      throw new UnauthorizedException();
    return digest(cookie);
  }
  cookie(req: Request, res: Response, token: string, expiresAt?: Date) {
    res.cookie(sessionName(req, this.config), token, {
      secure: this.config.lab === 'cloud',
      httpOnly: true,
      sameSite: 'strict',
      path: '/',
      maxAge: expiresAt ? Math.max(0, +expiresAt - Date.now()) : 900000,
    });
  }
  async prepare(tx: EntityManager, id: string, previous?: string) {
    const token = randomUUID();
    if (previous) {
      await tx.query('DELETE FROM account_sessions WHERE digest=$1', [previous]);
      await tx.query(
        "DELETE FROM sessions s USING members m WHERE s.digest=$1 AND m.id=s.member_id AND m.role='patient'",
        [previous],
      );
    }
    await tx.query('DELETE FROM account_sessions WHERE expires_at<=now()');
    await tx.query(
      "INSERT INTO account_sessions(digest,account_id,expires_at) VALUES($1,$2,now()+interval '15 minutes')",
      [digest(token), id],
    );
    return token;
  }
  async register(req: Request, input: Registration) {
    if (this.config.oidc || portalRole(req) !== 'patient' || !this.config.care)
      throw new ForbiddenException();
    const password = await encode(input.password);
    return this.db.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,25))', [input.handle]);
      const [row] = await tx.query(
        `INSERT INTO patient_accounts(handle,name,password)
       SELECT $1,$2,$3 WHERE NOT EXISTS (SELECT FROM members WHERE handle=$1 AND role='patient')
       ON CONFLICT DO NOTHING RETURNING id`,
        [input.handle, input.name.trim(), password],
      );
      if (!row) throw new ConflictException();
      const old = sid(req, this.config);
      return this.prepare(tx, row.id, old && digest(old));
    });
  }
  async password(req: Request, handle: string, password: string) {
    const portal = portalRole(req);
    if (!portal || this.config.oidc) throw new UnauthorizedException();
    if (portal === 'patient') {
      const [profile] = await this.db.query(
        'SELECT id,password FROM patient_accounts WHERE handle=$1 AND issuer IS NULL',
        [handle],
      );
      if (profile) {
        const value = await encode(password, profile.password.split(':')[0]);
        if (!timingSafeEqual(Buffer.from(value), Buffer.from(profile.password)))
          throw new UnauthorizedException();
        const old = sid(req, this.config);
        const token = await this.db.transaction((tx) =>
          this.prepare(tx, profile.id, old && digest(old)),
        );
        return { token };
      }
    }
    // Try independent credential roots. Matching handles never merge accounts.
    let wrongPortal = false;
    const matches: Actor[] = [];
    for (const clinic of ['north', 'south'] as const) {
      if (clinic === 'south' && this.config.lab === 'secure') continue;
      try {
        const actor = await this.identity.login(clinic, handle, password);
        if (portalAllows(portal, actor.role)) matches.push(actor);
        else wrongPortal = true;
      } catch (error) {
        if (!(error instanceof UnauthorizedException)) throw error;
      }
    }
    if (!matches.length) {
      if (wrongPortal) throw new ForbiddenException();
      throw new UnauthorizedException();
    }
    if (matches.length > 1) {
      // Unseeded cloud password labs have one reserved credential per staff role
      // and no cross-clinic link. Keep their original North entry point.
      if (
        this.config.lab === 'cloud' &&
        !this.config.sampleSchedule &&
        Object.hasOwn(this.config.passwords, handle)
      )
        return { actor: matches[0] };
      const linked = await this.accounts.local(matches[0].id);
      if (!matches.every((m) => linked?.at(m.clinic)?.id === m.id))
        throw new UnauthorizedException();
    }
    return { actor: matches[0] };
  }
  private async memberships(tx: EntityManager, req: SessionRequest, lock = false) {
    const me = req.currentSession;
    if (!me) throw new UnauthorizedException();
    const [session] = await tx.query(
      `SELECT s.issuer,s.subject FROM sessions s JOIN members m ON m.id=s.member_id AND s.clinic=m.clinic
     WHERE s.digest=$1 AND s.member_id=$2 AND s.clinic=$3 AND m.role=$4 AND m.access_state='active' AND s.expires_at>clock_timestamp()
     ${lock ? 'FOR UPDATE OF s' : ''}`,
      [this.key(req), me.id, me.clinic, me.role],
    );
    if (!session) throw new UnauthorizedException();
    const account = session.issuer
      ? await this.accounts.hosted(session.issuer, session.subject, tx)
      : await this.accounts.local(me.id, tx);
    if (account?.at(me.clinic)?.id !== me.id) throw new ForbiddenException();
    const automation = session.subject && e2eBinding(session.subject);
    if (automation && !this.config.oidc?.e2e?.permits(session.subject, me))
      throw new ForbiddenException();
    const destinations = account.memberships.filter(
      (m) =>
        (!automation || this.config.oidc?.e2e?.permits(session.subject, m)) &&
        portalAllows(portalRole(req), m.role) &&
        m.clinic !== 'sandbox' &&
        (this.config.lab !== 'secure' || m.clinic === 'north'),
    );
    return { destinations, automation };
  }
  async available(req: SessionRequest) {
    if (!portalRole(req) || !this.config.care) return undefined;
    return (await this.memberships(this.db.manager, req)).destinations.map((m) => m.clinic);
  }
  choices(req: SessionRequest) {
    if (
      !this.config.care ||
      portalRole(req) !== 'patient' ||
      (!req.profile && !req.currentSession)
    )
      throw new ForbiddenException();
    return Promise.all(
      (['north', 'south'] as const).map((site) => readCatalogue(this.db.manager, site)),
    );
  }
  async switch(req: SessionRequest, input: WorkspaceChoice) {
    const key = this.key(req);
    const me = req.profile ?? req.currentSession;
    if (!this.config.care || !me || me.id !== input.from) throw new ForbiddenException();
    const patient = portalRole(req) === 'patient';
    const token = randomUUID();
    try {
      await this.db.transaction('REPEATABLE READ', async (tx) => {
        if (req.profile) {
          const [valid] = await tx.query(
            'SELECT 1 FROM account_sessions WHERE digest=$1 AND account_id=$2 AND expires_at>clock_timestamp() FOR UPDATE',
            [key, me.id],
          );
          if (!valid) throw new UnauthorizedException();
        }
        const current = req.profile ? undefined : await this.memberships(tx, req, true);
        const target = current?.destinations.find((m) => m.clinic === input.clinic);
        if (input.optionId || input.quote || input.join) {
          if (!patient || !input.optionId || !input.quote) throw new BadRequestException();
          const catalogue = await readCatalogue(tx, input.clinic);
          if (
            !catalogue.services.some((s) =>
              s.options.some((o) => o.id === input.optionId && o.quote === input.quote),
            )
          )
            throw new ConflictException();
        }
        let id = target?.id;
        if (!id) {
          if (current?.automation) throw new ForbiddenException();
          if (!patient || !input.join || (this.config.oidc && !this.config.oidc.signup))
            throw new ForbiddenException();
          const [created] = await tx.query('SELECT open_patient_membership($1,$2) AS id', [
            key,
            input.clinic,
          ]);
          if (!created.id) throw new ConflictException();
          id = created.id as string;
        }
        const role = target?.role ?? 'patient';
        if (req.profile) {
          await tx.query(
            `INSERT INTO sessions(digest,clinic,member_id,expires_at,issuer,subject)
          SELECT $1,$2,$3,$4,o.issuer,o.subject FROM members m LEFT JOIN oidc_members o ON o.member_id=m.id AND o.clinic=m.clinic
          WHERE m.id=$3 AND m.clinic=$2`,
            [digest(token), input.clinic, id, me.expiresAt],
          );
        } else {
          await tx.query(
            'UPDATE sessions SET digest=$1,clinic=$2,member_id=$3 WHERE digest=$4',
            [digest(token), input.clinic, id, key],
          );
        }
        await audit(
          tx,
          { id, clinic: input.clinic, role, claims: [] },
          target ? 'workspace.opened' : 'workspace.joined',
          id,
        );
      });
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        ['23505', '40001', '40P01'].includes(error.driverError.code)
      )
        throw new ConflictException();
      throw error;
    }
    return { token, expiresAt: me.expiresAt };
  }
}

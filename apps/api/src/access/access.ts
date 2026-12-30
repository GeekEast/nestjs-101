import { e2eBinding } from './dev-e2e';
import { Authorization, claimsFor, type StaffOperation } from './authorization';
import {
  BadRequestException,
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  OnApplicationBootstrap,
  Scope,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector, REQUEST } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Request } from 'express';
import { DataSource, type EntityManager } from 'typeorm';
import { Member } from '../db/schema';
import { sampleClinicians, seedSampleSchedule } from '../db/sample-schedule';
import type { Clinic } from '@careflow/contracts';
import { Actor, Claim, Role } from '../appointments/domain';
import { SETTINGS, Settings } from '../settings';

export type SessionRequest = Request & {
  profile?: { id: string; name: string; expiresAt: Date };
  currentSession?: Pick<Actor, 'id' | 'role' | 'clinic'> & {
    name: string;
    handle: string;
    expiresAt: Date;
  };
};

type Context = SessionRequest & { actor: Actor; selected: Clinic };
export const LocalRegistration = () => SetMetadata('localRegistration', true);
export const Public = () => SetMetadata('public', true);
export const Roles = (...roles: Role[]) => SetMetadata('roles', roles);
export const Needs = (claim: Claim) => SetMetadata('claim', claim);
export const Current = createParamDecorator(
  (_, ctx: ExecutionContext): Actor => ctx.switchToHttp().getRequest<Context>().actor,
);
export const Site = createParamDecorator(
  (_, ctx: ExecutionContext): Clinic => ctx.switchToHttp().getRequest<Context>().selected,
);

const derive = promisify(scrypt);
export async function encode(password: string, salt: string = randomUUID()) {
  const key = (await derive(password, salt, 32)) as Buffer;
  return salt + ':' + key.toString('hex');
}

// Dev Web replaces this header. It can narrow access but never grant a role.
export function portalRole(req: Request) {
  const portal = req.header('x-careflow-portal');
  if (portal === undefined) return undefined;
  if (portal === 'patient') return 'patient';
  if (portal === 'clinician') return 'practitioner';
  if (portal === 'support') return 'support';
  throw new BadRequestException('Unknown portal');
}

export const SupportOnly = () => SetMetadata('supportOnly', true);
export const SessionInfo = () => SetMetadata('sessionInfo', true);
export function portalAllows(portal: ReturnType<typeof portalRole>, role: Role) {
  return (
    !portal ||
    (portal === 'support' ? role === 'receptionist' || role === 'admin' : role === portal)
  );
}

export function sessionName(req: Request, config: Settings) {
  const role = portalRole(req);
  if (!role) return 'sid';
  return (
    (config.lab === 'cloud' ? '__Host-careflow-' : 'sid-') +
    (role === 'practitioner' ? 'clinician' : role)
  );
}

export function sid(req: Request, config: Settings) {
  const name = sessionName(req, config);
  return req.headers.cookie
    ?.split(';')
    .map((pair) => pair.trim())
    .find((pair) => pair.startsWith(name + '='))
    ?.slice(name.length + 1)
    .match(/^[a-f0-9-]{36}$/)?.[0];
}

export const digest = (id: string) => createHash('sha256').update(id).digest('hex');

// This dedicated Auth0 tenant uses unlinked, provider-prefixed subjects.
const googlePrefix = 'google-oauth2|';
export function googlePatientSubject(subject: string) {
  return subject.startsWith(googlePrefix) && subject.length > googlePrefix.length;
}

@Injectable()
export class Identity implements OnApplicationBootstrap {
  constructor(
    private readonly db: DataSource,
    private readonly jwt: JwtService,
    @Inject(SETTINGS) private readonly config: Settings,
  ) {}

  async onApplicationBootstrap() {
    const clinics: Clinic[] = this.config.secure
      ? this.config.lab === 'secure'
        ? ['north']
        : ['north', 'south']
      : ['sandbox'];
    for (const clinic of clinics) {
      if (this.config.sampleSchedule)
        await seedSampleSchedule(this.db, clinic, this.config.care);
      for (const handle of ['doctor', 'second', 'desk', 'admin'] as const) {
        if (this.config.sampleSchedule && (handle === 'doctor' || handle === 'second'))
          continue;
        const role =
          handle === 'desk' ? 'receptionist' : handle === 'admin' ? 'admin' : 'practitioner';
        await this.db
          .createQueryBuilder()
          .insert()
          .into(Member)
          .values({
            clinic,
            id: randomUUID(),
            handle,
            role,
            name: handle + ' (' + clinic + ')',
            password: '',
            specialty: role === 'practitioner' ? 'general' : '',
            qualification: role === 'practitioner' ? 'Demo GP' : '',
          })
          .orIgnore()
          .execute();
      }
    }
    // Only the reserved local demo staff are explicitly provisioned in both
    // organizations. Hosted staff memberships come from verified issuer bindings.
    if (
      this.config.care &&
      (this.config.lab !== 'cloud' || this.config.sampleSchedule) &&
      !this.config.oidc &&
      clinics.length === 2
    ) {
      for (const handle of ['doctor', 'second', 'desk', 'admin']) {
        await this.db.query(
          `INSERT INTO staff_workplaces(account_id,clinic,member_id)
          SELECT n.id,m.clinic,m.id FROM members n JOIN members m ON m.handle=n.handle AND m.role=n.role
          WHERE n.clinic='north' AND n.handle=$1 AND n.password='' AND m.password=''
            AND m.clinic IN ('north','south') AND n.role<>'patient'
            AND NOT EXISTS (SELECT 1 FROM staff_workplaces w WHERE w.account_id=n.id)
          ON CONFLICT DO NOTHING`,
          [handle],
        );
      }
    }
  }

  async login(
    clinic: Clinic,
    handle: string,
    password: string,
  ): Promise<Actor & { accessRevision: number }> {
    if (this.config.oidc) throw new UnauthorizedException();
    const member = await this.db
      .getRepository(Member)
      .createQueryBuilder('m')
      .addSelect(['m.password', 'm.accessRevision'])
      .where("m.clinic = :clinic AND m.handle = :handle AND m.access_state='active'", {
        clinic,
        handle,
      })
      .getOne();
    if (!member) throw new UnauthorizedException();
    // A patient joining another clinic keeps one credential on the original membership.
    // Require an explicit link. Matching handles at different clinics never confer access.
    if (member.role === 'patient' && !member.password) {
      const [owner]: { password: string }[] = await this.db.query(
        `SELECT m.password FROM medical_records r JOIN members m ON m.id=r.account_id
           WHERE r.clinic=$1 AND r.patient_id=$2 AND m.handle=$3 AND m.role='patient'`,
        [clinic, member.id, handle],
      );
      if (!owner?.password) throw new UnauthorizedException();
      member.password = owner.password;
    }
    if (member.password) {
      const value = await encode(password, member.password.split(':')[0]);
      if (!timingSafeEqual(Buffer.from(value), Buffer.from(member.password)))
        throw new UnauthorizedException();
    } else {
      const passwords = this.config.passwords;
      if (
        !Object.hasOwn(passwords, handle) ||
        passwords[handle as keyof typeof passwords] !== password
      )
        throw new UnauthorizedException();
    }
    return {
      id: member.id,
      role: member.role,
      clinic,
      claims: claimsFor(member.role),
      accessRevision: member.accessRevision,
    };
  }
  token(actor: Actor) {
    return this.jwt.sign(actor, { expiresIn: '15m' });
  }
  private acceptsSubject(
    actor: Pick<Actor, 'clinic' | 'id' | 'role'>,
    subject?: string | null,
  ) {
    const options = this.config.oidc;
    if (subject && e2eBinding(subject)) return !!options?.e2e?.permits(subject, actor);
    return actor.role !== 'patient' || !options?.google || googlePatientSubject(subject ?? '');
  }
  async session(
    actor: Pick<Actor, 'clinic' | 'id' | 'role'>,
    previous?: string,
    subject?: string,
    manager: EntityManager = this.db.manager,
  ) {
    // Also covers a setup proof issued before Google-only mode was enabled.
    if (!this.acceptsSubject(actor, subject)) throw new ForbiddenException();
    const id = randomUUID();
    await manager.transaction(async (tx) => {
      const [active] = await tx.query(
        "SELECT 1 FROM members WHERE id=$1 AND clinic=$2 AND role=$3 AND access_state='active' FOR SHARE",
        [actor.id, actor.clinic, actor.role],
      );
      if (!active) throw new UnauthorizedException();
      await tx.query('DELETE FROM sessions WHERE expires_at <= now()');
      if (previous && actor.role === 'patient')
        await tx.query('DELETE FROM account_sessions WHERE digest=$1', [previous]);
      if (previous)
        await tx.query(
          `DELETE FROM sessions s USING members m
      WHERE s.digest=$1 AND m.clinic=s.clinic AND m.id=s.member_id
      AND (m.role=$2 OR (m.role IN ('admin','receptionist') AND $2 IN ('admin','receptionist')))`,
          [previous, actor.role],
        );
      await tx.query(
        "INSERT INTO sessions(digest,clinic,member_id,expires_at,issuer,subject) VALUES ($1,$2,$3,now()+interval '15 minutes',$4,$5)",
        [digest(id), actor.clinic, actor.id, this.config.oidc?.issuer ?? null, subject ?? null],
      );
    });
    return id;
  }
  async logout(req: Request) {
    const id = sid(req, this.config);
    if (id && portalRole(req) === 'patient')
      await this.db.query('DELETE FROM account_sessions WHERE digest=$1', [digest(id)]);
    if (id)
      await this.db.query(
        "DELETE FROM sessions s USING members m WHERE s.digest=$1 AND m.id=s.member_id AND m.clinic=s.clinic AND ($2::text IS NULL OR m.role=$2 OR ($2='support' AND m.role IN ('admin','receptionist')))",
        [digest(id), portalRole(req) ?? null],
      );
  }
  async profile(req: SessionRequest) {
    const cookie = sid(req, this.config);
    if (!cookie || portalRole(req) !== 'patient' || req.header('authorization')) return;
    const [profile] = await this.db.query(
      `SELECT a.id,a.name,s.expires_at AS "expiresAt"
       FROM account_sessions s JOIN patient_accounts a ON a.id=s.account_id
       WHERE s.digest=$1 AND s.expires_at>now() AND a.issuer IS NOT DISTINCT FROM $2::text
       AND ($3::text IS NULL OR a.subject LIKE $3)`,
      [
        digest(cookie),
        this.config.oidc?.issuer ?? null,
        this.config.oidc?.google ? googlePrefix + '_%' : null,
      ],
    );
    return profile as SessionRequest['profile'];
  }
  async authenticate(req: SessionRequest): Promise<Actor> {
    const auth = req.header('authorization');
    if (auth) {
      if (this.config.oidc) throw new UnauthorizedException();
      if (!auth.startsWith('Bearer ')) throw new UnauthorizedException();
      let actor: Actor & { accessRevision?: number };
      try {
        actor = this.jwt.verify<Actor>(auth.slice(7), { algorithms: ['HS256'] });
      } catch {
        throw new UnauthorizedException();
      }
      // Password-lab JWTs can outlive a membership or role. Recheck the
      // original binding without silently upgrading a token to a new role.
      const [active] = await this.db.query(
        "SELECT 1 FROM members WHERE id=$1 AND clinic=$2 AND role=$3 AND access_state='active' AND access_revision=$4",
        [actor.id, actor.clinic, actor.role, actor.accessRevision ?? 1],
      );
      if (!active || !Array.isArray(actor.claims)) throw new UnauthorizedException();
      return actor;
    }
    const id = sid(req, this.config);
    if (!id) throw new UnauthorizedException();
    const [row]: (NonNullable<SessionRequest['currentSession']> & {
      subject: string | null;
    })[] = await this.db.query(
      `SELECT m.clinic,m.id,m.role,m.name,m.handle,s.subject,s.expires_at AS "expiresAt" FROM sessions s
       JOIN members m ON m.id=s.member_id AND m.clinic=s.clinic
       WHERE m.access_state='active' AND s.digest=$1 AND s.expires_at>now() AND s.issuer IS NOT DISTINCT FROM $2::text
         AND (s.issuer IS NULL OR EXISTS(SELECT 1 FROM oidc_members o WHERE o.clinic=s.clinic
          AND o.member_id=s.member_id AND o.issuer=s.issuer AND o.subject=s.subject))`,
      [digest(id), this.config.oidc?.issuer ?? null],
    );
    if (!row) throw new UnauthorizedException();
    // Never expose the identity binding through the public session object.
    const { subject, ...member } = row;
    if (!this.acceptsSubject(member, subject)) throw new UnauthorizedException();
    if (member.role === 'practitioner')
      member.name = sampleClinicians.get(member.handle)?.name ?? member.name;
    req.currentSession = member;
    const { id: memberId, clinic, role } = member;
    return { id: memberId, clinic, role, claims: claimsFor(role) };
  }
}

@Injectable({ scope: Scope.REQUEST, durable: false })
export class AccessGuard implements CanActivate {
  constructor(
    @Inject(REQUEST) private readonly request: Context,
    @Inject(SETTINGS) private readonly config: Settings,
    private readonly identity: Identity,
    private readonly reflector: Reflector,
    private readonly authorization: Authorization,
  ) {}
  async canActivate(ctx: ExecutionContext) {
    const req = this.request;
    const route = ctx.getHandler();
    const supportOnly = this.reflector.get<boolean>('supportOnly', ctx.getClass());
    if (!this.config.secure) {
      if (supportOnly) throw new ForbiddenException();
      req.selected = 'sandbox';
      req.actor = {
        id: '00000000-0000-4000-8000-000000000000',
        clinic: 'sandbox',
        role: 'admin',
        claims: claimsFor('admin'),
      };
      return true;
    }
    const clinic = req.header('x-clinic') ?? 'north';
    if (clinic !== 'north' && (clinic !== 'south' || this.config.lab === 'secure'))
      throw new BadRequestException('Unknown clinic');
    req.selected = clinic;
    if (this.config.oidc) {
      if (this.reflector.get('sessionInfo', route)) {
        const res = ctx.switchToHttp().getResponse();
        res.set('X-CareFlow-Sign-In', 'oidc');
        if (portalRole(req) === 'patient') {
          if (this.config.oidc.google) res.set('X-CareFlow-Google', 'enabled');
          if (this.config.oidc.signup) res.set('X-CareFlow-Signup', 'patient');
        }
      }
      if (this.reflector.get('localRegistration', route)) throw new ForbiddenException();
    }
    if (this.reflector.get('public', route)) return true;
    const sessionRoute = this.reflector.get<boolean>('sessionInfo', route);
    if (sessionRoute && (req.profile = await this.identity.profile(req))) return true;
    const actor = (req.actor = await this.identity.authenticate(req));
    const required = portalRole(req);
    const roles = this.reflector.get<Role[]>('roles', route);
    const claim = this.reflector.get<Claim>('claim', route);
    const operation = this.reflector.get<StaffOperation>('operation', route);
    if (
      !this.authorization.allowsRoute(
        actor,
        sessionRoute &&
          required &&
          this.config.care &&
          !req.header('x-clinic') &&
          req.currentSession
          ? actor.clinic
          : clinic,
        roles,
        claim,
        operation,
      ) ||
      !portalAllows(required, actor.role) ||
      (supportOnly && (required !== 'support' || !operation)) ||
      (required === 'support' &&
        (!req.currentSession || (!supportOnly && !this.reflector.get('sessionInfo', route))))
    )
      throw new ForbiddenException();
    if (operation && this.authorization.enforcing) {
      if (!(await this.authorization.permits(actor, { permission: operation, clinic })))
        throw new ForbiddenException();
      // A role, session or hosted binding could have changed during the network call.
      const current = await this.identity.authenticate(req);
      if (
        current.id !== actor.id ||
        current.clinic !== actor.clinic ||
        current.role !== actor.role ||
        !this.authorization.check(current, { permission: operation, clinic })
      )
        throw new ForbiddenException();
    }
    return true;
  }
}

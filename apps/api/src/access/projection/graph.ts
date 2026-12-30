import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { request as send } from 'node:https';
import { setTimeout as delay } from 'node:timers/promises';
import type { Actor } from '../../appointments/domain';
import type { AuthorizationPort, PermissionCheck } from '../authorization';

type ObjectRef = { objectType: string; objectId: string };
export function ref(objectType: string, objectId: string): ObjectRef {
  return { objectType, objectId };
}
export function member(actor: Actor) {
  return ref('member', actor.clinic + '_' + actor.id);
}
export function tuple(resource: ObjectRef, relation: string, subject: ObjectRef) {
  return { resource, relation, subject: { object: subject } };
}

function target(request: PermissionCheck): [ObjectRef, string] {
  if ('visit' in request) {
    const id = request.visit.clinic + '_' + request.visit.id;
    if (request.permission === 'record.read_shared') {
      const source = request.source;
      return [
        ref(
          'disclosure',
          [id, source.clinic, source.patientId, request.visit.patientId].join('_'),
        ),
        'read',
      ];
    }
    return [
      ref('encounter', id),
      { 'appointment.read': 'see', 'chart.read': 'chart', 'record.treat': 'treat' }[
        request.permission
      ],
    ];
  }
  const operations = {
    'schedule.read': 'support',
    'patient.search': 'support',
    'patient.read_summary': 'support',
    'invoice.list': 'support',
    'activity.read': 'support',
    'staff.read': 'manager',
    'staff.manage': 'manager',
    'invoice.request_review': 'support',
    'notification.retry': 'support',
    'appointment.create.on_behalf': 'schedule',
    'appointment.reschedule.on_behalf': 'schedule',
    'appointment.cancel.on_behalf': 'schedule',
    'appointment.check_in.on_behalf': 'schedule',
    'invoice.resolve_review': 'finance',
    'invoice.refund': 'finance',
  };
  return [ref('organization', request.clinic), operations[request.permission]];
}

export type Relationship = ReturnType<typeof tuple>;
const marker = (id: string) =>
  tuple(ref('projection', 'current'), 'generation', ref('marker', id));
const key = (r: Relationship) =>
  [
    r.resource.objectType,
    r.resource.objectId,
    r.relation,
    r.subject.object.objectType,
    r.subject.object.objectId,
  ].join('|');

const service = 'https://careflow-spicedb:8443';

// Only the private gateway has the upstream key. Read renewed certificates on each call.
async function privateCall(path: string, body: unknown) {
  const pem = (name: string) => readFileSync('/graph-tls/' + name);
  const input = JSON.stringify(body);
  return new Promise<Response>((resolve, reject) => {
    const req = send(
      service + '/v1/' + path,
      {
        method: 'POST',
        agent: false,
        ca: pem('ca.crt'),
        cert: pem('tls.crt'),
        key: pem('tls.key'),
        signal: AbortSignal.timeout(path === 'permissions/check' ? 1500 : 5000),
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(input),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('error', reject);
        res.on('data', (chunk: Buffer) => {
          if ((size += chunk.length) > 4 * 1024 * 1024)
            return res.destroy(Error('Relationship response too large'));
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (res.statusCode !== 200)
            return reject(Error(path + ' returned HTTP ' + res.statusCode));
          resolve(new Response(Buffer.concat(chunks).toString('utf8')));
        });
      },
    );
    req.on('error', reject);
    req.end(input);
  });
}

// One graph exclusively owns these four resource types.
const types = ['organization', 'encounter', 'source_record', 'disclosure'];
export class SpiceDB implements AuthorizationPort {
  static dev() {
    return new SpiceDB(service, '');
  }
  constructor(
    private readonly origin: string,
    private readonly key: string,
  ) {
    if (!(origin === service && key === '') && !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin))
      throw new Error('Local SpiceDB required');
  }
  private async request(path: string, body: unknown) {
    const response =
      this.origin === service
        ? await privateCall(path, body)
        : await fetch(this.origin + '/v1/' + path, {
            method: 'POST',
            redirect: 'error',
            signal: AbortSignal.timeout(3000),
            headers: {
              Authorization: 'Bearer ' + this.key,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
          });
    if (!response.ok) throw new Error(path + ' returned HTTP ' + response.status);
    return response;
  }
  private async post(path: string, body: unknown) {
    const response = await this.request(path, body);
    return response.json() as Promise<{ permissionship?: string }>;
  }
  async ready() {
    for (let i = 0; i < 40; i++) {
      try {
        // A new datastore has no schema. Only wait for a listening HTTP gateway.
        const r = await fetch(this.origin + '/healthz', {
          redirect: 'error',
          signal: AbortSignal.timeout(1000),
        });
        await r.body?.cancel();
        if (r.status < 500) return;
      } catch {
        /* The port may be published before the service starts. */
      }
      await delay(250);
    }
    throw new Error('The SpiceDB gateway did not start');
  }

  async install(schema: string) {
    await this.post('schema/write', { schema });
  }
  private async read(resourceType: string): Promise<Relationship[]> {
    const response = await this.request('relationships/read', {
      consistency: { fullyConsistent: true },
      relationshipFilter: { resourceType },
    });
    const lines = (await response.text()).split('\n').filter(Boolean);
    return lines.map((line) => {
      const row = JSON.parse(line).result?.relationship as Relationship | undefined;
      if (!row || row.resource.objectType !== resourceType)
        throw new Error('Incomplete relationship stream');
      return tuple(row.resource, row.relation, row.subject.object);
    });
  }
  async generation() {
    const rows = await this.read('projection');
    if (rows.length === 0) return null;
    if (rows.length !== 1 || rows[0].resource.objectId !== 'current')
      throw new Error('Ambiguous graph checkpoint');
    return rows[0].subject.object.objectId;
  }
  async replace(base: string | null, desired: Relationship[]) {
    const actual = (await Promise.all(types.map((type) => this.read(type)))).flat();
    const have = new Map(actual.map((r) => [key(r), r]));
    const want = new Map(desired.map((r) => [key(r), r]));
    const next = randomUUID();
    const updates = [];
    for (const [k, relationship] of have)
      if (!want.has(k)) updates.push({ operation: 'OPERATION_DELETE', relationship });
    for (const [k, relationship] of want)
      if (!have.has(k)) updates.push({ operation: 'OPERATION_TOUCH', relationship });
    // Rotate even for a no-op. A previously timed-out writer can still be in flight.
    if (base) updates.push({ operation: 'OPERATION_DELETE', relationship: marker(base) });
    updates.push({ operation: 'OPERATION_TOUCH', relationship: marker(next) });
    if (updates.length > 1000) throw new Error('Authorization lab transaction limit exceeded');
    const filter = {
      resourceType: 'projection',
      optionalResourceId: 'current',
      optionalRelation: 'generation',
      ...(base
        ? { optionalSubjectFilter: { subjectType: 'marker', optionalSubjectId: base } }
        : {}),
    };
    await this.post('relationships/write', {
      optionalPreconditions: [
        { operation: base ? 'OPERATION_MUST_MATCH' : 'OPERATION_MUST_NOT_MATCH', filter },
      ],
      updates,
    });
    return next;
  }
  async update(operation: 'TOUCH' | 'DELETE', ...relationships: ReturnType<typeof tuple>[]) {
    await this.post('relationships/write', {
      updates: relationships.map((relationship) => ({
        operation: 'OPERATION_' + operation,
        relationship,
      })),
    });
  }
  async check(actor: Actor, request: PermissionCheck) {
    const [resource, permission] = target(request);
    const result = await this.post('permissions/check', {
      resource,
      permission,
      subject: { object: member(actor) },
      consistency: { fullyConsistent: true },
    });
    if (result.permissionship === 'PERMISSIONSHIP_HAS_PERMISSION') return true;
    if (result.permissionship === 'PERMISSIONSHIP_NO_PERMISSION') return false;
    throw new Error('Missing or conditional SpiceDB decision');
  }
}

import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  CommandHandler,
  QueryHandler,
  type ICommandHandler,
  type IQueryHandler,
} from '@nestjs/cqrs';
import { DataSource, type EntityManager } from 'typeorm';
import { RuleViolation, type Actor } from '../appointments/domain';
import { activeMember } from '../continuity/safety';
import { sampleClinicians } from '../db/sample-schedule';
import { audit } from '../db/audit';
import type { FileDecisionInput, FileView } from './views';

export type Upload = { originalname: string; mimetype: string; buffer: Buffer };
export const limit = 768 * 1024;
export function format(file: Upload | undefined) {
  if (!file || !file.buffer.length || file.buffer.length > limit)
    throw new BadRequestException();
  const { originalname: name, mimetype: m, buffer: b } = file;
  // Reject mismatched envelopes. These checks don't replace scanning or parse untrusted documents.
  if (
    /\.pdf$/i.test(name) &&
    m === 'application/pdf' &&
    /^%PDF-(1\.[0-7]|2\.0)[\r\n]/.test(b.subarray(0, 10).toString('latin1')) &&
    /startxref\s+\d+\s+%%EOF\s*$/.test(b.subarray(-128).toString('latin1'))
  )
    return 'pdf';
  if (
    /\.png$/i.test(name) &&
    m === 'image/png' &&
    b.length > 44 &&
    b.subarray(0, 16).toString('hex') === '89504e470d0a1a0a0000000d49484452' &&
    b.subarray(-12).toString('hex') === '0000000049454e44ae426082'
  )
    return 'png';
  if (
    /\.jpe?g$/i.test(name) &&
    m === 'image/jpeg' &&
    b.length > 16 &&
    b.subarray(0, 3).toString('hex') === 'ffd8ff' &&
    b.subarray(-2).toString('hex') === 'ffd9'
  )
    return 'jpg';
  throw new BadRequestException();
}

const authorized = (a: Actor) => {
  if (a.role === 'patient') return 'a."patientId"=$2';
  if (a.role === 'practitioner') return 'a."doctorId"=$2';
  throw new ForbiddenException();
};
const scope = (
  a: Actor,
  includeName = false,
) => ` FROM clinical_files f JOIN appointments a ON a.id=f.visit AND a.clinic=f.clinic
${includeName ? 'JOIN members m ON m.clinic=a.clinic AND m.id=a."' + (a.role === 'patient' ? 'doctorId' : 'patientId') + '"' : ''}
 WHERE f.clinic=$1 AND a.status='completed' AND ${authorized(a)}
 ${a.role === 'patient' ? 'AND (f.uploader=$2 OR f.shared_at IS NOT NULL)' : ''}`;

export class SubmitFile {
  constructor(
    readonly actor: Actor,
    readonly visit: string,
    readonly id: string,
    readonly file: Upload,
  ) {}
}
@CommandHandler(SubmitFile)
class SubmitHandler implements ICommandHandler<SubmitFile> {
  constructor(private db: DataSource) {}
  async execute({ actor: a, id, visit, file }: SubmitFile) {
    const kind = format(file);
    await this.db.transaction(async (tx) => {
      await activeMember(tx, a);
      const [row] = await tx.query(
        `SELECT a.id FROM appointments a WHERE a.clinic=$1 AND ${authorized(a)} AND a.id=$3 AND a.status='completed' FOR UPDATE`,
        [a.clinic, a.id, visit],
      );
      if (!row) throw new RuleViolation('missing');
      const rows = await tx.query(
        `INSERT INTO clinical_files(clinic,id,visit,uploader,format,content,bytes)
 SELECT $1,$2,$3,$4,$5,$6,$7 WHERE (SELECT count(*) FROM clinical_files WHERE clinic=$1 AND visit=$3 AND submitted>now()-interval '24 hours')<10
 ON CONFLICT DO NOTHING RETURNING id`,
        [a.clinic, id, visit, a.id, kind, file.buffer, file.buffer.length],
      );
      if (!rows.length) throw new RuleViolation('stale');
      await audit(tx, a, 'file.uploaded', id);
    });
  }
}
export class ListFiles {
  constructor(
    readonly actor: Actor,
    readonly offset: number,
  ) {}
}
@QueryHandler(ListFiles)
class ListHandler implements IQueryHandler<ListFiles> {
  constructor(private db: DataSource) {}
  execute({ actor: a, offset }: ListFiles) {
    return this.db.transaction(async (tx) => {
      await activeMember(tx, a);
      const rows = await tx.query<(FileView & { handle: string })[]>(
        `SELECT m.handle,f.id,f.visit,f.format,f.bytes,f.submitted,f.expires,f.revision,f.uploader=$2 AS mine,
 CASE WHEN f.content IS NOT NULL AND f.expires<=now() THEN 'expired' ELSE f.state END AS state,
 a."startsAt",m.name AS counterpart,
 EXISTS(SELECT 1 FROM audit l WHERE l.clinic=f.clinic AND l.target=f.id AND l.actor_id=$2 AND l.action='file.downloaded') AS opened
 ${scope(a, true)}
 ORDER BY f.submitted DESC,f.id LIMIT 20 OFFSET $3`,
        [a.clinic, a.id, offset],
      );
      return rows.map(({ handle, ...item }) => ({
        ...item,
        counterpart:
          a.role === 'patient'
            ? (sampleClinicians.get(handle)?.name ?? item.counterpart)
            : item.counterpart,
      }));
    });
  }
}

type Locked = { state: string; revision: number; format: string; uploader: string };
async function lock(tx: EntityManager, a: Actor, id: string) {
  await activeMember(tx, a);
  const [row] = await tx.query<Locked[]>(
    `SELECT f.state,f.revision,f.format,f.uploader ${scope(a)} AND f.id=$3 FOR UPDATE OF f`,
    [a.clinic, a.id, id],
  );
  if (!row) throw new RuleViolation('missing');
  return row;
}
export class DownloadFile {
  constructor(
    readonly actor: Actor,
    readonly id: string,
  ) {}
}
@QueryHandler(DownloadFile)
class DownloadHandler implements IQueryHandler<DownloadFile> {
  constructor(private db: DataSource) {}
  execute({ actor: a, id }: DownloadFile) {
    return this.db.transaction(async (tx) => {
      const row = await lock(tx, a, id);
      if (row.state !== 'shared' && !(a.role === 'practitioner' && row.state === 'review'))
        throw new RuleViolation('stale');
      const [file] = await tx.query<{ content: Buffer }[]>(
        'SELECT content FROM clinical_files WHERE clinic=$1 AND id=$2 AND expires>clock_timestamp() AND content IS NOT NULL',
        [a.clinic, id],
      );
      if (!file) throw new RuleViolation('stale');
      await audit(tx, a, 'file.downloaded', id);
      return { format: row.format, bytes: file.content };
    });
  }
}
export class DecideFile {
  constructor(
    readonly actor: Actor,
    readonly id: string,
    readonly input: FileDecisionInput,
  ) {}
}
@CommandHandler(DecideFile)
class DecideHandler implements ICommandHandler<DecideFile> {
  constructor(private db: DataSource) {}
  execute({ actor: a, id, input: { revision, action } }: DecideFile) {
    return this.db.transaction(async (tx) => {
      const row = await lock(tx, a, id);
      if (a.role !== 'practitioner' && (action !== 'withdraw' || row.uploader !== a.id))
        throw new ForbiddenException();
      if (revision !== row.revision || (action !== 'withdraw' && row.state !== 'review'))
        throw new RuleViolation('stale');
      const state = { withdraw: 'withdrawn', share: 'shared', reject: 'rejected' }[action];
      const [, n] = await tx.query(
        `UPDATE clinical_files f SET state=$4,revision=revision+1,
 shared_at=CASE WHEN $4='shared' THEN clock_timestamp() ELSE shared_at END,
 expires=CASE WHEN $4='shared' THEN clock_timestamp()+interval '7 days' ELSE expires END,
 content=CASE WHEN $4='shared' THEN content ELSE NULL END
 WHERE f.clinic=$1 AND f.id=$2 AND f.content IS NOT NULL AND f.expires>clock_timestamp()
 AND ($4<>'shared' OR EXISTS(SELECT 1 FROM audit WHERE clinic=$1 AND target=$2 AND actor_id=$3 AND action='file.downloaded'))`,
        [a.clinic, id, a.id, state],
      );
      if (!n) throw new RuleViolation('stale');
      await audit(tx, a, 'file.' + state, id);
    });
  }
}
export const fileHandlers = [SubmitHandler, ListHandler, DownloadHandler, DecideHandler];

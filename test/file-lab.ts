import { type TestContext } from 'node:test';
import { randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { clinic, startConsultation } from './clinic';

export async function fileLab(t: TestContext) {
  const c = await clinic(t, 'care', undefined, true);
  const doctor = await c.staff('doctor'),
    patient = await c.patient();
  const visit = await startConsultation(c, doctor, patient, '2099-02-02T00:00:00Z');
  await visit.complete();
  const root = '/clinical-files';
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const bytes = Buffer.from(await pdf.save());
  type Person = typeof doctor;
  const upload = (
    who: Person,
    id = randomUUID(),
    file = bytes,
    name = 'example.pdf',
    v = visit.id,
  ) =>
    c.http
      .post(root + '/' + v + '/' + id)
      .set(who.headers)
      .attach('file', file, name);
  const list = async (who: Person) =>
    (await c.http.get(root).set(who.headers).expect(200)).body;
  const read = (who: Person, id: string) => c.http.get(root + '/' + id).set(who.headers);
  const decide = (who: Person, id: string, action: string, revision: number) =>
    c.http
      .post(root + '/' + id)
      .set(who.headers)
      .send({ action, revision });
  const stored = async (id: string) =>
    (
      await c.db.query(
        'SELECT state,content IS NULL as removed FROM clinical_files WHERE id=$1',
        [id],
      )
    )[0];
  return {
    ...c,
    otherPatient: c.patient,
    patient,
    doctor,
    visit,
    upload,
    list,
    read,
    decide,
    bytes,
    stored,
    root,
  };
}

import { randomUUID } from 'node:crypto';
import { MoreThan, type DataSource } from 'typeorm';
import type { Clinic } from '@careflow/contracts';
import { readCatalogue } from '../catalogue';
import { Member, Slot } from './schema';

// Reserved lab handles. Registered practitioners always have a dr_ prefix.
export const sampleClinicians = new Map([
  [
    'doctor',
    {
      name: 'Dr Mia Chen',
      specialty: 'General practice',
      qualification: 'MBBS, FRACGP',
      languages: ['English', 'Mandarin'],
      times: [0, 2, 4, 48, 50],
    },
  ],
  [
    'second',
    {
      name: 'Dr Arjun Patel',
      specialty: 'Family medicine',
      qualification: 'MD, FRACGP',
      languages: ['English', 'Hindi'],
      times: [1, 3, 5, 49, 52],
    },
  ],
  [
    'third',
    {
      name: 'Dr Isla Bennett',
      specialty: 'General practice',
      qualification: 'MBChB, FRACGP',
      languages: ['English', 'French'],
      times: [2, 6, 7, 51, 54],
    },
  ],
]);

// Two days in Sydney. Use the UTC half-hour grid and keep existing bookings on restart.
export async function seedSampleSchedule(db: DataSource, clinic: Clinic, hybrid = false) {
  const now = new Date();
  const day = 86400000;
  const start = Math.ceil((now.getTime() + day / 2) / day) * day;
  await db.transaction(async (tx) => {
    const options = hybrid
      ? (await readCatalogue(tx, clinic)).services.find((s) => s.id === 'general-consultation')
          ?.options
      : [];

    for (const [handle, profile] of sampleClinicians) {
      const { name, specialty, qualification, times } = profile;
      // The third example is for scheduling only. It has no configured staff login.
      await tx
        .createQueryBuilder()
        .insert()
        .into(Member)
        .values({
          id: randomUUID(),
          clinic,
          handle,
          role: 'practitioner',
          name,
          specialty,
          qualification,
          password: '',
        })
        .orIgnore()
        .execute();
      const { id: doctorId } = await tx.findOneByOrFail(Member, {
        clinic,
        handle,
        role: 'practitioner',
      });
      if (hybrid && !options?.length) continue;
      if (await tx.existsBy(Slot, { clinic, doctorId, startsAt: MoreThan(now) })) continue;
      await tx
        .createQueryBuilder()
        .insert()
        .into(Slot)
        .values(
          times.map((offset) => ({
            id: randomUUID(),
            clinic,
            doctorId,
            optionIds: options
              ?.filter(
                (o) =>
                  o.mode !== 'in_person' ||
                  o.location.id ===
                    (clinic === 'south' ? 'river' : handle === 'second' ? 'park' : 'harbour'),
              )
              .map((o) => o.id),
            startsAt: new Date(start + offset * 1800000),
          })),
        )
        .orIgnore()
        .execute();
    }
  });
}

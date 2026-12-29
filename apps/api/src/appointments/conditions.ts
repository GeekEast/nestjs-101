import { BadRequestException } from '@nestjs/common';
import type { Appointment } from './domain';
import type { Conditional } from './port';

export function tag(visit: Pick<Appointment, 'id' | 'version'>) {
  return '"' + visit.id + ':' + visit.version + '"';
}

// Only a single reviewed appointment is a valid precondition for these commands.
export function conditions(key?: string, match?: string): Conditional {
  if (key !== undefined && !/^[A-Za-z0-9._:-]{1,128}$/.test(key))
    throw new BadRequestException();
  if (match === undefined) return { key };
  if (!/^"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}:[1-9][0-9]{0,15}"$/.test(match))
    throw new BadRequestException();
  return { key, match };
}

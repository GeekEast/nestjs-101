import 'reflect-metadata';
import {
  Body,
  ConflictException,
  Controller,
  Injectable,
  Module,
  NotFoundException,
  Post,
  ValidationPipe,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { BookInput, DoctorInput, PatientInput, SlotInput } from './dto';

// Optional counterexample. Two processes have two independent calendars.
@Injectable()
class Directory {
  readonly patients = new Set<string>();
  readonly doctors = new Set<string>();
  add(set: Set<string>, name: string) {
    const id = randomUUID();
    set.add(id);
    return { id, name };
  }
}
@Controller()
class MembersController {
  constructor(private readonly directory: Directory) {}
  @Post('patients') patient(@Body() p: PatientInput) {
    return this.directory.add(this.directory.patients, p.name);
  }
  @Post('practitioners') doctor(@Body() d: DoctorInput) {
    return this.directory.add(this.directory.doctors, d.name);
  }
}
@Module({ controllers: [MembersController], providers: [Directory], exports: [Directory] })
class MembersModule {}

@Controller()
class Calendar {
  constructor(private readonly directory: Directory) {}
  private readonly slots = new Map<string, SlotInput>();
  private readonly taken = new Set<string>();
  @Post('slots') publish(@Body() slot: SlotInput) {
    if (!this.directory.doctors.has(slot.doctorId)) throw new NotFoundException();
    const id = randomUUID();
    this.slots.set(id, slot);
    return { id, ...slot };
  }
  @Post('appointments') book(@Body() input: BookInput) {
    const slot = this.slots.get(input.slotId);
    if (!slot || !this.directory.patients.has(input.patientId)) throw new NotFoundException();
    const keys = [slot.doctorId, input.patientId].map((id) => id + '/' + slot.startsAt);
    if (keys.some((k) => this.taken.has(k))) throw new ConflictException();
    for (const k of keys) this.taken.add(k);
    return { id: randomUUID(), ...input };
  }
}
@Module({ imports: [MembersModule], controllers: [Calendar] })
class IntroModule {}

export async function intro() {
  const app = await NestFactory.create(IntroModule, { logger: false });
  app.useGlobalPipes(
    new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }),
  );
  await app.init();
  return app;
}
if (require.main === module) {
  require('dotenv/config');
  const port = Number(process.env.PORT ?? 3100);
  void intro().then(async (app) => {
    await app.listen(port, '127.0.0.1');
    console.log('In-memory comparison on ' + port);
  });
}

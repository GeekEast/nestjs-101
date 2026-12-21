import { Injectable } from '@nestjs/common';
import { InjectModel, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { isUUID } from 'class-validator';
import { RequestMessage } from '@careflow/contracts';
import { Projection } from '@careflow/activity';

@Schema({ collection: 'waiting', versionKey: false })
export class Waiting {
  @Prop({ type: String }) _id!: string;
  @Prop() clinic!: string;
  @Prop() patientId!: string;
  @Prop() ticketId!: string;
  @Prop() joined!: Date;
}
export const waitingSchema = SchemaFactory.createForClass(Waiting);
waitingSchema.index({ clinic: 1, joined: 1, _id: 1 });

@Injectable()
export class PatientServices {
  constructor(
    @InjectModel(Waiting.name) private readonly waiting: Model<Waiting>,
    private readonly activity: Projection,
  ) {}
  async respond(msg: RequestMessage) {
    const { clinic } = msg;
    if (!['north', 'south'].includes(clinic)) throw new Error('Invalid clinic');
    if ('patientId' in msg && !isUUID(msg.patientId)) throw new Error('Invalid patient');
    switch (msg.op) {
      case 'timeline':
        if (!isUUID(msg.patientId)) throw new Error('Invalid patient');
        return this.activity.read(clinic, msg.patientId);
      case 'join': {
        const { patientId } = msg;
        if (!isUUID(patientId)) throw new Error('Invalid patient');
        const entry = await this.waiting
          .findOneAndUpdate(
            { _id: clinic + ':' + patientId },
            { $setOnInsert: { clinic, patientId, ticketId: randomUUID(), joined: new Date() } },
            { upsert: true, new: true },
          )
          .lean();
        return { ticketId: entry!.ticketId, patientId };
      }
      case 'front':
        return this.waiting
          .findOne({ clinic }, { _id: 0, ticketId: 1, patientId: 1 })
          .sort({ joined: 1, _id: 1 })
          .lean();
      case 'ack':
        if (!isUUID(msg.ticketId)) throw new Error('Invalid ticket');
        await this.waiting.deleteOne({ clinic, ticketId: msg.ticketId });
        return true;
      default:
        throw new Error('Unknown operation');
    }
  }
}

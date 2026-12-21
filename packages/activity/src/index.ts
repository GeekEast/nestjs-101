import { Injectable, Module } from '@nestjs/common';
import { InjectModel, MongooseModule, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { Clinic, Fact } from '@careflow/contracts';

@Schema({ collection: 'activity', versionKey: false })
class Activity {
  @Prop({ type: String }) _id!: string;
  @Prop() clinic!: string;
  @Prop() patientId!: string;
  @Prop() appointmentId!: string;
  @Prop() version!: number;
  @Prop() kind!: string;
  @Prop() at!: string;
  @Prop() startsAt!: string;
  @Prop() notification!: string;
}
const schema = SchemaFactory.createForClass(Activity);
schema.index({ clinic: 1, patientId: 1, at: -1 });

@Injectable()
export class Projection {
  constructor(@InjectModel(Activity.name) private readonly model: Model<Activity>) {}
  async deliver(event: Fact) {
    const { eventId, clinic, patientId, appointmentId, kind, version, at, startsAt } = event;
    // The simulated notification and timeline entry share one atomic inbox write.
    const notification = 'Demo visit ' + kind + ' · ' + startsAt;
    await this.model.updateOne(
      { _id: eventId },
      {
        $setOnInsert: {
          clinic,
          patientId,
          appointmentId,
          kind,
          version,
          at,
          startsAt,
          notification,
        },
      },
      { upsert: true },
    );
  }
  read(clinic: Clinic, patientId: string) {
    return this.model
      .find({ clinic, patientId })
      .sort({ at: -1, version: -1, _id: 1 })
      .limit(50)
      .lean()
      .exec();
  }
}
@Module({
  imports: [MongooseModule.forFeature([{ name: Activity.name, schema }])],
  providers: [Projection],
  exports: [Projection],
})
export class ProjectionModule {}

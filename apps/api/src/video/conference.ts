import { AccessToken, RoomServiceClient, TrackSource, TwirpError } from 'livekit-server-sdk';
import type { Settings } from '../settings';

export abstract class VideoConferencePort {
  abstract createRoom(room: string): Promise<void>;
  abstract issueJoinCredentials(
    room: string,
    role: 'patient' | 'practitioner',
  ): Promise<{ serverUrl: string; token: string }>;
  abstract closeRoom(room: string): Promise<void>;
}

export class LiveKitAdapter implements VideoConferencePort {
  private readonly client: RoomServiceClient;
  constructor(
    private readonly options: NonNullable<Settings['video']>,
    private readonly scribe = false,
  ) {
    this.client = new RoomServiceClient(options.apiUrl, options.key, options.secret, {
      requestTimeout: 5,
    });
  }

  async createRoom(room: string) {
    await this.client.createRoom({
      name: room,
      maxParticipants: this.scribe ? 3 : 2,
      emptyTimeout: 300,
      departureTimeout: 120,
    });
  }

  async issueJoinCredentials(room: string, role: 'patient' | 'practitioner') {
    const grant = new AccessToken(this.options.key, this.options.secret, {
      identity: role,
      ttl: 60,
    });
    grant.addGrant({
      room,
      roomJoin: true,
      canSubscribe: true,
      canPublish: true,
      canPublishSources: [TrackSource.CAMERA, TrackSource.MICROPHONE],
      canPublishData: false,
    });
    return { serverUrl: this.options.wsUrl, token: await grant.toJwt() };
  }

  async closeRoom(room: string) {
    try {
      await this.client.deleteRoom(room);
    } catch (error) {
      if (!(error instanceof TwirpError && error.code === 'not_found')) throw error;
    }
  }
}

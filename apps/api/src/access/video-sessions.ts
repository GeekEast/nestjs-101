import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { Response } from 'express';
import { SETTINGS, Settings } from '../settings';
import { digest, sessionName, sid, type SessionRequest } from './access';

@Injectable()
export class VideoSessions {
  constructor(
    private readonly db: DataSource,
    @Inject(SETTINGS) private readonly config: Settings,
  ) {}
  async renew(req: SessionRequest, res: Response, room: string) {
    const id = sid(req, this.config);
    if (!id || !req.currentSession) throw new UnauthorizedException();
    // Never resurrect a logged-out or expired session. Cap the sliding window at login + 90 minutes.
    const [rows] = await this.db.query(
      `
      UPDATE sessions s SET expires_at=least(now()+interval '15 minutes',s.issued_at+interval '90 minutes')
      FROM appointments a WHERE s.digest=$1 AND s.member_id=$2 AND s.clinic=$3 AND s.expires_at>now()
      AND s.issued_at+interval '90 minutes'>now() AND a.video_id=$4 AND a.clinic=s.clinic
      AND a.status='in_progress' AND a.video_ended_at IS NULL AND a.video_started_at>now()-interval '60 minutes'
      RETURNING s.expires_at`,
      [digest(id), req.currentSession.id, req.currentSession.clinic, room],
    );
    if (!rows.length) throw new UnauthorizedException();
    res.cookie(sessionName(req, this.config), id, {
      secure: this.config.lab === 'cloud',
      httpOnly: true,
      sameSite: 'strict',
      expires: rows[0].expires_at,
    });
  }
}

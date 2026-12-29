import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Dialog } from '@careflow/ui';
import { createApiClient, type components } from '@careflow/api-client';
import { Mic, MicOff, PhoneOff, Video, VideoOff } from 'lucide-react';
import type { LocalTrack, Room } from 'livekit-client';
import { currentPortal, type Session } from '../portal-core/identity';
import './video.css';

const api = createApiClient(currentPortal);
type Entry = components['schemas']['RoomEntry'];
type Stage =
  'idle' | 'requesting' | 'preview' | 'connecting' | 'live' | 'reconnecting' | 'ended';
type Connection = { tracks: LocalTrack[]; room?: Room; abort: AbortController; timer?: number };

function dispose(c: Connection) {
  c.abort.abort();
  window.clearInterval(c.timer);
  c.tracks.forEach((track) => {
    track.detach();
    track.stop();
  });
  void c.room?.disconnect();
}

export function VideoVisit({
  member,
  entry,
  refresh,
  recheck,
}: {
  member: Session;
  entry: Entry;
  refresh: () => void;
  recheck: () => void;
}) {
  const patient = member.role === 'patient';
  const active = useRef<Connection | null>(null);
  const local = useRef<HTMLVideoElement>(null);
  const remote = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const [stage, setStage] = useState<Stage>('idle');
  const [problem, setProblem] = useState('');
  const [off, setOff] = useState({ audio: false, video: false });
  const [visible, setVisible] = useState(false);
  const [present, setPresent] = useState(false);
  const [silent, setSilent] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const params = { header: { 'x-clinic': member.clinic }, path: { id: entry.id } };
  const body = { arrivalId: entry.arrivalId };
  const connected = stage === 'live' || stage === 'reconnecting';
  const canJoin = !patient || entry.video === 'open';
  function leave(message = '') {
    const c = active.current;
    active.current = null;
    if (c) dispose(c);
    setStage('idle');
    setProblem(message);
    setBusy(false);
    setVisible(false);
    setPresent(false);
    setSilent(false);
    setBlocked(false);
    setOff({ audio: false, video: false });
  }
  useEffect(() => {
    const hide = () => leave();
    window.addEventListener('pagehide', hide);
    return () => {
      window.removeEventListener('pagehide', hide);
      const c = active.current;
      active.current = null;
      if (c) dispose(c);
    };
  }, []);
  async function preview() {
    if (active.current) return;
    const c: Connection = { tracks: [], abort: new AbortController() };
    active.current = c;
    setProblem('');
    setStage('requesting');
    try {
      const { createLocalTracks } = await import('livekit-client');
      if (c.abort.signal.aborted) return;
      c.tracks = await createLocalTracks({
        audio: true,
        video: { resolution: { width: 960, height: 540, frameRate: 24 } },
      });
      if (c.abort.signal.aborted) {
        dispose(c);
        return;
      }
      const camera = c.tracks.find((track) => track.kind === 'video');
      if (!camera || !local.current || !c.tracks.some((track) => track.kind === 'audio'))
        throw Error();
      camera.attach(local.current);
      setStage('preview');
    } catch {
      if (active.current === c)
        leave(
          'Could not open your camera and microphone. Check device permissions and try again.',
        );
    }
  }

  async function toggle(kind: 'audio' | 'video') {
    const c = active.current;
    const track = c?.tracks.find((t) => t.kind === kind);
    if (!track || busy) return;
    setBusy(true);
    try {
      if (track.isMuted) await track.unmute();
      else await track.mute();
      if (active.current !== c) {
        track.stop();
        return;
      }
      setOff((prior) => ({ ...prior, [kind]: track.isMuted }));
    } catch {
      if (active.current === c)
        leave('Your device stopped responding. Check your devices and join again.');
    } finally {
      if (active.current === c) setBusy(false);
    }
  }

  async function join() {
    const c = active.current;
    if (!c || c.room || stage !== 'preview') return;
    setStage('connecting');
    const signal = () => AbortSignal.any([c.abort.signal, AbortSignal.timeout(10000)]);
    try {
      const { Room, RoomEvent } = await import('livekit-client');
      if (c.abort.signal.aborted) return;
      const room = (c.room = new Room());
      const { data, response } = await api.POST('/appointments/{id}/video/join', {
        params,
        body,
        signal: signal(),
      });
      if (!data || !response.ok) throw Error();
      if (c.abort.signal.aborted) return;
      const other = currentPortal === 'patient' ? 'practitioner' : 'patient';
      const update = () => {
        if (active.current !== c) return;
        const peer = room.remoteParticipants.get(other);
        setPresent(!!peer);
        setVisible(!!peer?.isCameraEnabled);
        setSilent(!!peer && !peer.isMicrophoneEnabled);
      };
      room
        .on(RoomEvent.TrackSubscribed, (track, _pub, participant) => {
          if (active.current !== c || participant.identity !== other) return;
          const element = track.kind === 'video' ? remote.current : audio.current;
          if (element) track.attach(element);
          update();
        })
        .on(RoomEvent.TrackUnsubscribed, (track) => {
          track.detach();
          update();
        })
        .on(RoomEvent.TrackMuted, update)
        .on(RoomEvent.TrackUnmuted, update)
        .on(RoomEvent.ParticipantConnected, update)
        .on(RoomEvent.ParticipantDisconnected, update)
        .on(RoomEvent.AudioPlaybackStatusChanged, () => {
          if (active.current === c) setBlocked(!room.canPlaybackAudio);
        })
        .on(RoomEvent.Reconnecting, () => {
          if (active.current === c) setStage('reconnecting');
        })
        .on(RoomEvent.Reconnected, () => {
          if (active.current === c) {
            setStage('live');
            update();
          }
        })
        .on(RoomEvent.Disconnected, () => {
          if (active.current === c) {
            leave('Video disconnected. Check the visit status before joining again.');
            refresh();
          }
        });
      const relay =
        data.serverUrl === 'wss://' + location.host &&
        /^pr-[1-9][0-9]*\.preview\.tronai\.com\.au$/.test(location.hostname);
      await room.connect(
        data.serverUrl,
        data.token,
        relay ? { rtcConfig: { iceTransportPolicy: 'relay' } } : undefined,
      );
      if (c.abort.signal.aborted) {
        await room.disconnect();
        return;
      }
      await Promise.all(c.tracks.map((track) => room.localParticipant.publishTrack(track)));
      if (c.abort.signal.aborted) return;
      setStage('live');
      update();
      refresh();
      const renew = async () => {
        try {
          const result = await api.POST('/appointments/{id}/video/renew', {
            params,
            body,
            signal: signal(),
          });
          if (!result.response.ok) throw Error();
          if (active.current === c) recheck();
        } catch {
          if (active.current === c) {
            leave('Could not renew your session. Sign in again if needed.');
            recheck();
            refresh();
          }
        }
      };
      c.timer = window.setInterval(() => void renew(), 240000);
      await renew();
    } catch {
      if (active.current === c) {
        leave('Could not connect. Check the visit status and try again.');
        refresh();
      }
    }
  }

  async function end() {
    setClosing(true);
    leave();
    try {
      const { response } = await api.POST('/appointments/{id}/video/end', {
        params,
        body,
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw Error();
      setStage('ended');
    } catch {
      setProblem('Could not confirm video closure. Refresh to check the visit status.');
    } finally {
      setClosing(false);
      refresh();
    }
  }
  if (stage === 'ended') return <p>Video ended. Finish your notes below.</p>;
  const show = stage !== 'idle';
  return (
    <div className="visit-video" role="region" aria-label="Video consultation">
      <div className="media-heading">
        <strong role="status">
          {stage === 'requesting'
            ? 'Checking devices…'
            : stage === 'preview'
              ? 'Only you can see this preview'
              : stage === 'connecting'
                ? 'Connecting…'
                : stage === 'reconnecting'
                  ? 'Reconnecting…'
                  : connected
                    ? present
                      ? 'Connected'
                      : 'Waiting for ' + entry.name
                    : 'Video consultation'}
        </strong>
        <span>No recording</span>
      </div>
      {problem && <Alert tone="warning">{problem}</Alert>}
      {!show && (
        <p>
          {canJoin
            ? 'Check your camera and microphone before joining.'
            : 'Check your devices now. You can join when your clinician opens video.'}
        </p>
      )}
      <div className="media-stage" hidden={!show} data-connected={connected}>
        <video
          ref={remote}
          aria-label="Remote camera"
          autoPlay
          playsInline
          hidden={!connected || !visible}
        />
        <audio ref={audio} autoPlay />
        {connected && !visible && (
          <span className="media-fallback">
            {present ? 'Camera off' : 'Waiting for ' + entry.name}
          </span>
        )}
        {connected && present && (
          <span className="media-name">
            {entry.name}
            {silent ? ' · Muted' : ''}
          </span>
        )}
        <div className="media-self">
          <video
            ref={local}
            muted
            autoPlay
            playsInline
            aria-label="Camera preview"
            hidden={off.video}
          />
          {off.video && <VideoOff aria-label="Camera off" />}
        </div>
      </div>
      {blocked && (
        <Button variant="secondary" onClick={() => void active.current?.room?.startAudio()}>
          Enable sound
        </Button>
      )}
      <div className="media-actions">
        {!show && (
          <Button variant="secondary" disabled={closing} onClick={() => void preview()}>
            <Video size={18} />
            Check devices
          </Button>
        )}
        {(connected || stage === 'preview') && (
          <>
            <Button variant="secondary" disabled={busy} onClick={() => void toggle('audio')}>
              {off.audio ? <MicOff size={17} /> : <Mic size={17} />}
              {off.audio ? 'Unmute' : 'Mute'}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => void toggle('video')}>
              {off.video ? <VideoOff size={17} /> : <Video size={17} />}
              {off.video ? 'Start camera' : 'Stop camera'}
            </Button>
          </>
        )}
        {stage === 'preview' && (
          <Button disabled={!canJoin || busy} onClick={() => void join()}>
            {canJoin ? 'Join video' : 'Waiting for clinician'}
          </Button>
        )}
        {show && (
          <Button variant="ghost" onClick={() => leave()}>
            {connected ? (
              <>
                <PhoneOff size={17} />
                Leave video
              </>
            ) : (
              'Cancel'
            )}
          </Button>
        )}
        {!patient && (connected || entry.video === 'open') && (
          <Dialog
            destructive
            trigger={
              <Button variant="secondary" disabled={closing}>
                End video
              </Button>
            }
            title="End video for both of you?"
            description="Ending video clears the transcript and any AI draft you have not added to your notes. You cannot reopen video. The consultation stays open."
            confirm="End for everyone"
            cancel="Go back"
            onConfirm={() => void end()}
          >
            <strong>{entry.name}</strong>
          </Dialog>
        )}
      </div>
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { createApiClient, type components } from '@careflow/api-client';
import { Alert, Button } from '@careflow/ui';
import { Mic, MicOff } from 'lucide-react';
import type { LocalAudioTrack, Room } from 'livekit-client';
import type { Session } from '../portal-core/identity';

const api = createApiClient('clinician');
type Entry = components['schemas']['RoomEntry'];
type Capture = { abort: AbortController; room?: Room; track?: LocalAudioTrack; timer?: number };

function dispose(c: Capture) {
  c.abort.abort();
  window.clearInterval(c.timer);
  c.track?.stop();
  void c.room?.disconnect();
}

// Only mounted for a current, granted, in-person visit. Never capture on mount or resume.
export function RoomMicrophone({
  entry,
  member,
  refresh,
}: {
  entry: Entry;
  member: Session;
  refresh: () => void;
}) {
  const active = useRef<Capture | null>(null);
  const [stage, setStage] = useState<'off' | 'starting' | 'live' | 'closing' | 'ended'>('off');
  const [problem, setProblem] = useState('');
  const params = { header: { 'x-clinic': member.clinic }, path: { id: entry.id } };
  const body = { arrivalId: entry.arrivalId, roomNotice: entry.roomNotice };
  function stop(message = '') {
    const c = active.current;
    active.current = null;
    if (c) dispose(c);
    setStage('off');
    setProblem(message);
  }
  useEffect(() => {
    const hide = () => {
      if (document.hidden || !document.visibilityState)
        stop('Microphone off. Restart when everyone is ready.');
    };
    const exit = () => stop();
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', exit);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', exit);
      const c = active.current;
      active.current = null;
      if (c) dispose(c);
    };
  }, []);
  async function start() {
    if (
      active.current ||
      !entry.roomNotice ||
      entry.roomConsent !== 'granted' ||
      document.hidden
    )
      return;
    const c: Capture = { abort: new AbortController() };
    active.current = c;
    setProblem('');
    setStage('starting');
    const signal = () => AbortSignal.any([c.abort.signal, AbortSignal.timeout(10000)]);
    const fail = () => {
      if (active.current === c) {
        stop('Microphone off. Check permission and consent, or continue with manual notes.');
        refresh();
      }
    };
    try {
      const { Room, RoomEvent, createLocalAudioTrack } = await import('livekit-client');
      if (c.abort.signal.aborted) return;
      c.track = await createLocalAudioTrack();
      if (c.abort.signal.aborted) return dispose(c);
      c.track.mediaStreamTrack.addEventListener('ended', fail, { once: true });
      const { data } = await api.POST('/appointments/{id}/video/join', {
        params,
        body,
        signal: signal(),
      });
      if (!data) throw Error();
      if (c.abort.signal.aborted) return;
      const room = (c.room = new Room());
      room.on(RoomEvent.Disconnected, fail).on(RoomEvent.Reconnecting, fail);
      const relay =
        data.serverUrl === 'wss://' + location.host &&
        /^pr-[1-9][0-9]*\.preview\.tronai\.com\.au$/.test(location.hostname);
      await room.connect(data.serverUrl, data.token, {
        autoSubscribe: false,
        ...(relay ? { rtcConfig: { iceTransportPolicy: 'relay' as const } } : {}),
      });
      if (c.abort.signal.aborted) return dispose(c);
      const renew = async () => {
        const result = await api.POST('/appointments/{id}/video/renew', {
          params,
          body,
          signal: signal(),
        });
        if (!result.response.ok) throw Error();
      };
      await renew();
      if (c.abort.signal.aborted) return;
      await room.localParticipant.publishTrack(c.track);
      if (c.abort.signal.aborted) return dispose(c);
      c.timer = window.setInterval(() => void renew().catch(fail), 240000);
      setStage('live');
      refresh();
    } catch {
      fail();
    }
  }
  async function end() {
    stop();
    setStage('closing');
    try {
      const result = await api.POST('/appointments/{id}/video/end', {
        params,
        body,
        signal: AbortSignal.timeout(10000),
      });
      if (!result.response.ok) throw Error();
      setStage('ended');
    } catch {
      stop('Microphone off. Refresh to check whether the session ended.');
    } finally {
      refresh();
    }
  }
  if (stage === 'ended') return <p>Room microphone session ended.</p>;
  return (
    <div className="room-review">
      <h3>Room microphone</h3>
      <p role="status">
        {stage === 'live'
          ? 'Microphone on. Keep this tab visible. Pause before anyone else enters.'
          : stage === 'starting'
            ? 'Connecting microphone…'
            : 'Microphone off. Only start when everyone in the room agrees.'}
      </p>
      {problem && <Alert tone="warning">{problem}</Alert>}
      <div className="room-actions">
        {stage === 'off' ? (
          <Button onClick={() => void start()}>
            <Mic aria-hidden size={17} />
            Start microphone
          </Button>
        ) : (
          stage !== 'closing' && (
            <Button onClick={() => stop()}>
              <MicOff aria-hidden size={17} />
              Stop microphone
            </Button>
          )
        )}
        {entry.roomMic === 'open' && (
          <Button variant="secondary" disabled={stage === 'closing'} onClick={() => void end()}>
            End AI notes
          </Button>
        )}
      </div>
      {entry.roomMic === 'open' && (
        <p>
          Stop the microphone to review your draft. Ending AI notes clears unsaved transcript
          and draft suggestions.
        </p>
      )}
    </div>
  );
}

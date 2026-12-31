import { useEffect, useState } from 'react';
import {
  castControl,
  castStatus,
  type Action,
  type Device,
  type Playback,
} from './api';

interface RemoteProps {
  device: Device;
  isImage: boolean;
  onEnd: () => void;
  onError: (error: unknown) => void;
}

const MAX_FAILURES = 3;

const clock = (seconds: number) =>
  new Date(seconds * 1000).toISOString().slice(11, 19);

export function Remote({ device, isImage, onEnd, onError }: RemoteProps) {
  const [playback, setPlayback] = useState<Playback>();
  const [dragging, setDragging] = useState<number>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let timer: number;
    let active = true;
    let failures = 0;
    const poll = async () => {
      try {
        const status = await castStatus(device);
        if (!active) return;
        if (!status) return onEnd();
        failures = 0;
        setPlayback(status);
      } catch (error) {
        if (!active) return;
        // A brief network drop must not close the remote while the TV keeps playing.
        if (++failures >= MAX_FAILURES) {
          onError(error);
          return onEnd();
        }
      }
      timer = window.setTimeout(poll, 1000);
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [device, onEnd, onError]);

  const send = async (action: Action) => {
    setBusy(true);
    try {
      await castControl(device, action);
      if (action === 'stop') return onEnd();
      const status = await castStatus(device);
      if (status) setPlayback(status);
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
      setDragging(undefined);
    }
  };

  const time = dragging ?? playback?.time ?? 0;

  // React's onChange fires while dragging; the native event fires once, on release.
  const seekOnRelease = (input: HTMLInputElement | null) => {
    const seek = () => void send({ seek: input!.valueAsNumber });
    input?.addEventListener('change', seek);
    return () => input?.removeEventListener('change', seek);
  };

  return (
    <div className="stack">
      <p>In riproduzione su {device.name}</p>
      {!playback && <p role="status">Caricamento…</p>}
      {playback && !isImage && playback.duration && (
        <div className="row">
          <input
            ref={seekOnRelease}
            type="range"
            min={0}
            max={playback.duration}
            value={time}
            aria-label="Posizione"
            aria-valuetext={clock(time)}
            disabled={busy}
            onChange={event => setDragging(event.target.valueAsNumber)}
          />
          <span>
            {clock(time)} / {clock(playback.duration)}
          </span>
        </div>
      )}
      <div className="row">
        {playback && !isImage && (
          <button
            className="primary"
            disabled={busy}
            onClick={() => void send(playback.paused ? 'play' : 'pause')}
          >
            {playback.paused ? 'Riproduci' : 'Pausa'}
          </button>
        )}
        <button disabled={busy} onClick={() => void send('stop')}>
          Interrompi
        </button>
      </div>
    </div>
  );
}

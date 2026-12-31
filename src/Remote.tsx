import { useEffect, useRef, useState } from 'react';
import {
  castControl,
  castStatus,
  type Action,
  type Device,
  type Playback,
} from './api';
import { Icon } from './Icon';
import { Select } from './Select';
import { Slider } from './Slider';
import { subtitleName } from './subtitles';

interface RemoteProps {
  device: Device;
  isImage: boolean;
  subtitles: string[];
  subtitle: number | null;
  onSubtitle: (subtitle: number | null) => void;
  onPrevious?: () => void;
  onNext?: () => void;
  onEnd: (finished: boolean) => void;
  onError: (error: unknown) => void;
}

const MAX_FAILURES = 3;
const SKIP_SECONDS = 10;
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

const clock = (seconds: number) =>
  new Date(seconds * 1000).toISOString().slice(seconds < 3600 ? 14 : 11, 19);

export function Remote({
  device,
  isImage,
  subtitles,
  subtitle,
  onSubtitle,
  onPrevious,
  onNext,
  onEnd,
  onError,
}: RemoteProps) {
  const [playback, setPlayback] = useState<Playback>();
  const [busy, setBusy] = useState(false);
  const stopping = useRef(false);

  useEffect(() => {
    let timer: number;
    let active = true;
    let failures = 0;
    const poll = async () => {
      try {
        const status = await castStatus(device);
        if (!active) return;
        if (!status) return onEnd(false);
        // A photo has no end: it stays on screen until the user moves on.
        if (status.finished && !isImage) return onEnd(!stopping.current);
        failures = 0;
        setPlayback(status);
      } catch (error) {
        if (!active) return;
        // A brief network drop must not close the remote while the TV keeps playing.
        if (++failures >= MAX_FAILURES) {
          onError(error);
          return onEnd(false);
        }
      }
      timer = window.setTimeout(poll, 1000);
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [device, isImage, onEnd, onError]);

  const send = async (action: Action) => {
    setBusy(true);
    stopping.current = action === 'stop';
    try {
      await castControl(device, action);
      if (typeof action === 'object' && 'subtitle' in action)
        onSubtitle(action.subtitle);
      if (action === 'stop') return onEnd(false);
      const status = await castStatus(device);
      if (status && !status.finished) setPlayback(status);
    } catch (error) {
      stopping.current = false;
      onError(error);
    } finally {
      setBusy(false);
    }
  };

  const skip = (seconds: number) => {
    if (!playback) return;
    const target = Math.max(0, playback.time + seconds);
    void send({ seek: Math.min(target, playback.duration ?? target) });
  };

  const playLabel = playback?.paused ? 'Riproduci' : 'Pausa';
  const muteLabel = playback?.muted ? 'Riattiva audio' : 'Muto';

  return (
    <>
      <p className="hint" role="status">
        {!playback
          ? 'Caricamento…'
          : `${playback.paused && !isImage ? 'In pausa' : 'In riproduzione'} su ${device.name}`}
      </p>
      {playback && !isImage && playback.duration && (
        <Slider
          label="Posizione"
          value={playback.time}
          max={playback.duration}
          step={1}
          format={time => `${clock(time)} / ${clock(playback.duration ?? 0)}`}
          disabled={busy}
          onCommit={seek => send({ seek })}
        />
      )}
      <div className="transport">
        {(onPrevious || onNext) && (
          <button
            className="round"
            aria-label="Precedente"
            title="Precedente"
            disabled={busy || !onPrevious}
            onClick={onPrevious}
          >
            <Icon name="previous" />
          </button>
        )}
        {!isImage && (
          <button
            className="round"
            aria-label="Indietro di 10 secondi"
            title="Indietro di 10 secondi"
            disabled={busy || !playback}
            onClick={() => skip(-SKIP_SECONDS)}
          >
            <Icon name="back" />
          </button>
        )}
        {!isImage && (
          <button
            className="round primary"
            aria-label={playLabel}
            title={playLabel}
            disabled={busy || !playback}
            onClick={() => void send(playback?.paused ? 'play' : 'pause')}
          >
            <Icon name={playback?.paused ? 'play' : 'pause'} />
          </button>
        )}
        {!isImage && (
          <button
            className="round"
            aria-label="Avanti di 10 secondi"
            title="Avanti di 10 secondi"
            disabled={busy || !playback}
            onClick={() => skip(SKIP_SECONDS)}
          >
            <Icon name="forward" />
          </button>
        )}
        {(onPrevious || onNext) && (
          <button
            className="round"
            aria-label="Successivo"
            title="Successivo"
            disabled={busy || !onNext}
            onClick={onNext}
          >
            <Icon name="next" />
          </button>
        )}
      </div>
      {playback && !isImage && (
        <div className="options">
          {subtitles.length > 0 && (
            <Select
              label="Sottotitoli"
              value={String(subtitle ?? '')}
              disabled={busy}
              onChange={value =>
                void send({ subtitle: value === '' ? null : Number(value) })
              }
            >
              <option value="">Nessuno</option>
              {subtitles.map((name, i) => (
                <option key={i} value={i}>
                  {subtitleName(name)}
                </option>
              ))}
            </Select>
          )}
          <Select
            label="Velocità"
            value={String(playback.speed)}
            disabled={busy}
            onChange={value => void send({ speed: Number(value) })}
          >
            {SPEEDS.map(speed => (
              <option key={speed} value={speed}>
                {speed === 1 ? 'Normale' : `${speed.toLocaleString('it')}×`}
              </option>
            ))}
          </Select>
        </div>
      )}
      <div className="bar">
        {playback && !isImage && (
          <div className="volume">
            <button
              className="round quiet"
              aria-label={muteLabel}
              title={muteLabel}
              disabled={busy}
              onClick={() => void send({ mute: !playback.muted })}
            >
              <Icon name={playback.muted ? 'muted' : 'volume'} />
            </button>
            {playback.volume !== null && (
              <Slider
                label="Volume"
                value={playback.volume}
                max={1}
                step={0.01}
                format={level => `${Math.round(level * 100)}%`}
                disabled={busy}
                onCommit={volume => send({ volume })}
              />
            )}
          </div>
        )}
        <button disabled={busy} onClick={() => void send('stop')}>
          <Icon name="stop" />
          Interrompi
        </button>
      </div>
    </>
  );
}

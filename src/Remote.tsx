import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  castControl,
  castStatus,
  deviceName,
  KINDS,
  type Action,
  type Device,
  type MediaInfo,
  type Part,
  type Playback,
} from './api';
import { Icon } from './Icon';
import { useMenu } from './menu';
import { Select, Unavailable } from './Select';
import { SeekBar } from './SeekBar';
import { Slider } from './Slider';
import { SubtitleSelect } from './SubtitleSelect';
import { currentLanguage, t } from './language';

interface RemoteProps {
  device: Device;
  media: MediaInfo;
  parts?: Part[];
  subtitle: number | null;
  onSubtitle: (subtitle: number | null) => void;
  /** Needed to change subtitles the TV does not know yet. */
  onResend?: (subtitle: number | null) => void;
  audio: ReactNode;
  /** Shown above the position. */
  info: ReactNode;
  onSpeedIgnored: (speed: number) => void;
  onPrevious?: () => void;
  onNext?: () => void;
  /** `time` is the last known position. */
  onEnd: (finished: boolean, time: number) => void;
  /** Called at every new position. */
  onTime: (time: number, duration: number) => void;
  onError: (error: unknown) => void;
}

const MAX_FAILURES = 3;
const SKIP_SECONDS = 10;
const END_SECONDS = 3;
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export function Remote({
  device,
  media,
  parts,
  subtitle,
  onSubtitle,
  onResend,
  audio,
  info,
  onSpeedIgnored,
  onPrevious,
  onNext,
  onEnd,
  onTime,
  onError,
}: RemoteProps) {
  const [playback, setPlayback] = useState<Playback>();
  const [busy, setBusy] = useState(false);
  const stopping = useRef(false);
  const position = useRef(0);
  const isImage = media.mime.startsWith('image/');

  useEffect(() => {
    let timer: number;
    let active = true;
    let failures = 0;
    let atEnd = false;
    const poll = async () => {
      try {
        const status = await castStatus(device);
        if (!active) return;
        // Many DLNA TVs just stop at the end, without saying why.
        if (!status) return onEnd(atEnd && !stopping.current, position.current);
        position.current = status.time || position.current;
        // The TV accepts files it cannot open, then drops them as if they were over.
        if (
          status.finished &&
          !position.current &&
          !isImage &&
          !stopping.current
        ) {
          onError(t('cannotPlay'));
          return onEnd(false, position.current);
        }
        // A photo has no end: it stays on screen until the user moves on.
        if (status.finished && !isImage)
          return onEnd(!stopping.current, position.current);
        failures = 0;
        atEnd =
          device.kind === 'dlna' &&
          !!status.duration &&
          status.time > status.duration - END_SECONDS;
        if (status.time > 0) onTime(status.time, status.duration ?? 0);
        setPlayback(status);
      } catch (error) {
        if (!active) return;
        // A brief network drop must not close the remote while the TV keeps playing.
        if (++failures >= MAX_FAILURES) {
          onError(error);
          return onEnd(false, position.current);
        }
      }
      timer = window.setTimeout(poll, 1000);
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [device, isImage, onEnd, onTime, onError]);

  const send = async (action: Action) => {
    setBusy(true);
    stopping.current = action === 'stop';
    try {
      const applied = await castControl(device, action);
      if (!applied && typeof action === 'object' && 'speed' in action)
        onSpeedIgnored(action.speed);
      if (typeof action === 'object' && 'subtitle' in action)
        onSubtitle(action.subtitle);
      if (action === 'stop') return onEnd(false, position.current);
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

  // While a command is on its way the buttons are off, and so is the menu.
  const ready = !busy && !!playback;
  const toggle = () => void send(playback?.paused ? 'play' : 'pause');
  useMenu({
    play: () => ready && !isImage && toggle(),
    back: () => ready && !isImage && skip(-SKIP_SECONDS),
    forward: () => ready && !isImage && skip(SKIP_SECONDS),
    mute: () => ready && !isImage && void send({ mute: !playback.muted }),
    previous: () => !busy && onPrevious?.(),
    next: () => !busy && onNext?.(),
    stop: () => !busy && void send('stop'),
  });

  // No list of dependencies: the keys must act on what is on screen now.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
        return;
      const isArrow = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
      if (!isArrow && event.key !== ' ') return;
      // The focused control keeps the keys it already uses.
      const users = isArrow ? 'input, select' : 'button, select';
      if (event.target instanceof Element && event.target.matches(users))
        return;
      if (document.querySelector('dialog[open]')) return;
      event.preventDefault();
      if (!ready || isImage) return;
      if (isArrow)
        skip(event.key === 'ArrowLeft' ? -SKIP_SECONDS : SKIP_SECONDS);
      else if (!event.repeat) toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const notWithThis = t('notWith', { tool: KINDS[device.kind] });
  const left =
    playback && !playback.paused && !isImage && playback.duration
      ? (playback.duration - playback.time) / (playback.speed ?? 1)
      : 0;
  const end = new Date(Date.now() + left * 1000).toLocaleTimeString(
    currentLanguage(),
    { hour: '2-digit', minute: '2-digit' },
  );
  const playLabel = playback?.paused ? t('play') : t('pause');
  const muteLabel = playback?.muted ? t('unmute') : t('mute');

  return (
    <>
      <p className="hint" role="status">
        {!playback
          ? t('loading')
          : `${playback.paused && !isImage ? t('pausedOn') : t('playingOn')} ${deviceName(device)}`}
        {left > 0 && `, ${t('endsAt', { time: end })}`}
      </p>
      <button
        className="stop"
        disabled={busy}
        onClick={() => void send('stop')}
      >
        <Icon name="stop" />
        {t('stop')}
      </button>
      {info}
      {playback && !isImage && playback.duration && (
        <SeekBar
          media={media}
          parts={parts}
          value={playback.time}
          duration={playback.duration}
          disabled={busy}
          onCommit={seek => send({ seek })}
        />
      )}
      <div className="transport">
        {(onPrevious || onNext) && (
          <button
            className="round"
            aria-label={t('previous')}
            title={t('previous')}
            disabled={busy || !onPrevious}
            onClick={onPrevious}
          >
            <Icon name="previous" />
          </button>
        )}
        {!isImage && (
          <button
            className="round"
            aria-label={t('back10')}
            title={`${t('back10')} (←)`}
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
            title={`${playLabel} (${t('space')})`}
            disabled={busy || !playback}
            onClick={toggle}
          >
            <Icon name={playback?.paused ? 'play' : 'pause'} />
          </button>
        )}
        {!isImage && (
          <button
            className="round"
            aria-label={t('forward10')}
            title={`${t('forward10')} (→)`}
            disabled={busy || !playback}
            onClick={() => skip(SKIP_SECONDS)}
          >
            <Icon name="forward" />
          </button>
        )}
        {(onPrevious || onNext) && (
          <button
            className="round"
            aria-label={t('next')}
            title={t('next')}
            disabled={busy || !onNext}
            onClick={onNext}
          >
            <Icon name="next" />
          </button>
        )}
      </div>
      {playback && !isImage && (
        <div className="options">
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
          {audio}
          {device.kind === 'chromecast' && media.subtitles.length > 0 && (
            <SubtitleSelect
              subtitles={media.subtitles}
              value={subtitle}
              disabled={busy}
              onChange={chosen =>
                onResend ? onResend(chosen) : void send({ subtitle: chosen })
              }
            />
          )}
          {media.mime.startsWith('video/') &&
            (device.kind !== 'chromecast' ||
              (media.downloading && !media.subtitles.length)) && (
              <Unavailable
                label={t('subtitles')}
                reason={
                  device.kind === 'chromecast' ? t('whenComplete') : notWithThis
                }
              />
            )}
          {playback.speed === null ? (
            <Unavailable label={t('speed')} reason={notWithThis} />
          ) : (
            <Select
              label={t('speed')}
              value={String(playback.speed)}
              disabled={busy}
              onChange={value => void send({ speed: Number(value) })}
            >
              {SPEEDS.map(speed => (
                <option key={speed} value={speed}>
                  {speed === 1
                    ? t('normal')
                    : `${speed.toLocaleString(currentLanguage())}×`}
                </option>
              ))}
            </Select>
          )}
        </div>
      )}
    </>
  );
}

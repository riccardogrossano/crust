import { useEffect, useRef, useState } from 'react';
import { AIRPLAY, watchAirPlay } from './airplay';
import { getDevices, KINDS, type Device, type MediaInfo } from './api';
import { isAirPlayFormat, unsupported } from './files';
import { t } from './language';
import { poll } from './poll';
import { Select } from './Select';

const AUTO = 'auto';
const TARGET_KEY = 'target';
const TARGET_NAME_KEY = 'targetName';

/** Why AirPlay cannot take a file, if so. */
export const airPlayFormatProblem = (media: MediaInfo) => {
  if (media.prepared !== null) return t('notPrepared');
  return isAirPlayFormat(media.name) ? undefined : unsupported([media.name]);
};

/** Why AirPlay cannot be used now, if so. The format comes first: `found` lags behind it. */
const airPlayProblem = (found: boolean, media?: MediaInfo) => {
  if (!media) return t('openFirst');
  const problem = airPlayFormatProblem(media);
  if (problem || found) return problem;
  return 'WebKitPlaybackTargetAvailabilityEvent' in window
    ? t('noTv')
    : t('macOnly');
};

/** Where to cast: the device the user chose, or the best one for this file. */
export function useTarget(
  media: MediaInfo | undefined,
  /** The user picked a TV in the AirPlay menu of macOS. */
  onAirPlay: () => void,
  onError: (error: unknown) => void,
) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [targetId, setTargetId] = useState(
    () => localStorage.getItem(TARGET_KEY) ?? AUTO,
  );
  const [airPlayFound, setAirPlayFound] = useState(false);

  useEffect(() => {
    // An equal list must stay the same object, not to render everything again.
    const update = (next: Device[]) =>
      setDevices(old =>
        JSON.stringify(old) === JSON.stringify(next) ? old : next,
      );
    return poll(getDevices, update, onError, 2000);
  }, [onError]);

  const connected = useRef(onAirPlay);
  useEffect(() => {
    connected.current = onAirPlay;
  });
  useEffect(() => watchAirPlay(setAirPlayFound, () => connected.current()), []);

  const chosen = devices.find(({ id }) => id === targetId);
  const problem = airPlayProblem(airPlayFound, media);
  const airPlay = !problem;
  // By default Chromecast, which offers the most, then AirPlay, then DLNA.
  // Speakers only for music.
  const suitable = devices.filter(
    ({ speaker }) => !speaker || media?.mime.startsWith('audio/'),
  );
  const chromecast = suitable.find(({ kind }) => kind === 'chromecast');
  const automatic = chromecast ?? (airPlay ? undefined : suitable[0]);
  // Never replaced by another one, which could be in a different room.
  const missing = !chosen && targetId !== AUTO && targetId !== AIRPLAY.id;
  const useAirPlay =
    airPlay && !chosen && !missing && (targetId === AIRPLAY.id || !automatic);
  const target = useAirPlay || missing ? undefined : (chosen ?? automatic);

  const choose = (id: string) => {
    setTargetId(id);
    localStorage.setItem(TARGET_KEY, id);
    const name = devices.find(device => device.id === id)?.name;
    if (name) localStorage.setItem(TARGET_NAME_KEY, name);
  };

  return {
    devices,
    /** What the menu shows as chosen. */
    selected:
      chosen || missing || (useAirPlay && targetId === AIRPLAY.id)
        ? targetId
        : AUTO,
    missing,
    /** Why AirPlay cannot be used, if so. */
    problem,
    automaticLabel: automatic
      ? `${automatic.name} (auto: ${KINDS[automatic.kind]})`
      : airPlay && 'AirPlay (auto)',
    /** None with AirPlay, whose TV is chosen in the menu of macOS. */
    target,
    /** Undefined when there is nothing to cast to. */
    tool: useAirPlay ? ('airplay' as const) : target?.kind,
    choose,
  };
}

interface TargetSelectProps {
  tv: ReturnType<typeof useTarget>;
  casting: boolean;
}

/** Every tool stays in the menu, so it is clear which ones cannot be used now. */
export function TargetSelect({ tv, casting }: TargetSelectProps) {
  const options = (kind: 'chromecast' | 'dlna') => {
    const found = tv.devices.filter(device => device.kind === kind);
    if (!found.length)
      return (
        <option disabled>
          {KINDS[kind]}: {t('noTv')}
        </option>
      );
    return found.map(({ id, name }) => (
      <option key={id} value={id}>
        {name} ({KINDS[kind]})
      </option>
    ));
  };

  return (
    <Select
      label={t('castTo')}
      value={tv.selected}
      disabled={casting}
      title={casting ? t('stopToChangeTv') : undefined}
      onChange={tv.choose}
    >
      <option value={AUTO}>{tv.automaticLabel || t('lookingForTvs')}</option>
      {tv.missing && (
        <option value={tv.selected} disabled>
          {localStorage.getItem(TARGET_NAME_KEY) ?? 'TV'}
          {/* While casting, the remote already tells how it goes. */}
          {!casting && `: ${t('notAvailable')}`}
        </option>
      )}
      {options('chromecast')}
      <option value={AIRPLAY.id} disabled={!!tv.problem}>
        AirPlay{tv.problem && `: ${tv.problem}`}
      </option>
      {options('dlna')}
    </Select>
  );
}

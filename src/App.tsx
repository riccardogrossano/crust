import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open } from '@tauri-apps/plugin-dialog';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  addSubtitle,
  cancelPrepare,
  castControl,
  castLoad,
  castStatus,
  getDevices,
  keepAwake,
  KINDS,
  deviceName,
  prepareAudio,
  shareFile,
  type Device,
  type MediaInfo,
} from './api';
import { AudioSelect } from './AudioSelect';
import {
  fileType,
  isAirPlayFormat,
  isSupported,
  SUPPORTED,
  unsupported,
} from './files';
import { History } from './History';
import { remember, rememberTime } from './recent';
import { Icon } from './Icon';
import { Queue } from './Queue';
import { Remote } from './Remote';
import { SeekBar } from './SeekBar';
import { Screen } from './Screen';
import { Select } from './Select';
import { SubtitleSelect } from './SubtitleSelect';
import { UpdateNotice } from './UpdateNotice';
import {
  AIRPLAY,
  isAirPlayConnected,
  setAirPlayFile,
  showAirPlayMenu,
  watchAirPlay,
} from './airplay';
import logo from '../src-tauri/icons/icon.svg';

const AUTO = 'auto';
const TARGET_KEY = 'target';

/** Why AirPlay cannot take a file, if so. */
const airPlayFormatProblem = (media: MediaInfo) => {
  if (media.prepared !== null) return 'non per le copie preparate';
  return isAirPlayFormat(media.name) ? undefined : unsupported([media.name]);
};

/** Why AirPlay cannot be used now, if so. The format comes first: `found` lags behind it. */
const airPlayProblem = (found: boolean, media?: MediaInfo) => {
  if (!media) return 'prima apri un file';
  const problem = airPlayFormatProblem(media);
  if (problem || found) return problem;
  return 'WebKitPlaybackTargetAvailabilityEvent' in window
    ? 'nessuna TV trovata'
    : 'solo su Mac';
};

export function App() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [targetId, setTargetId] = useState(
    () => localStorage.getItem(TARGET_KEY) ?? AUTO,
  );
  const [airPlayFound, setAirPlayFound] = useState(false);

  const [files, setFiles] = useState<string[]>([]);
  const [current, setCurrent] = useState<string>();
  const [media, setMedia] = useState<MediaInfo>();
  /** Where to start from, in seconds. */
  const [position, setPosition] = useState(0);
  const [subtitle, setSubtitle] = useState<number | null>(null);
  // Kept by name, so the next file of the queue uses the same language.
  const subtitleLabel = useRef<string>(undefined);

  const [casting, setCasting] = useState<Device>();
  const [loading, setLoading] = useState(false);
  /** From 0 to 1 while a copy is being prepared. */
  const [progress, setProgress] = useState<number>();
  /** The speed the TV ignored, while asking whether to prepare a copy. */
  const [wantedSpeed, setWantedSpeed] = useState<number>();
  // Preparing takes long: what was on when it started may have changed.
  const latest = useRef({ casting, subtitle });
  useEffect(() => {
    latest.current = { casting, subtitle };
  });
  const [updating, setUpdating] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [error, setError] = useState<string>();

  const showError = useCallback((e: unknown) => setError(String(e)), []);

  useEffect(() => {
    // An equal list must stay the same object: Remote restarts when its callbacks change.
    const update = (next: Device[]) =>
      setDevices(old =>
        JSON.stringify(old) === JSON.stringify(next) ? old : next,
      );
    const refresh = () => void getDevices().then(update, showError);
    refresh();
    const timer = setInterval(refresh, 2000);
    return () => clearInterval(timer);
  }, [showError]);

  const chosen = devices.find(({ id }) => id === targetId);
  const problem = airPlayProblem(airPlayFound, media);
  const airPlay = !problem;
  // By default Chromecast, which offers the most, then AirPlay, then DLNA.
  const chromecast = devices.find(({ kind }) => kind === 'chromecast');
  const automatic = chromecast ?? (airPlay ? undefined : devices[0]);
  const useAirPlay =
    airPlay && !chosen && (targetId === AIRPLAY.id || !automatic);

  /** Shares one file of the queue, the only one the LAN can reach. */
  const openFile = useCallback(async (path: string) => {
    const shared = await shareFile(path);
    const start = remember(path);
    const match = shared.subtitles.indexOf(subtitleLabel.current ?? '?');
    const track = match < 0 ? null : match;
    setWantedSpeed(undefined);
    setMedia(shared);
    setSubtitle(track);
    setCurrent(path);
    setPosition(start);
    return { shared, track, start };
  }, []);

  const preview = useCallback(
    async (path: string) => {
      setError(undefined);
      setLoading(true);
      try {
        await openFile(path);
      } catch (e) {
        showError(e);
      } finally {
        setLoading(false);
      }
    },
    [openFile, showError],
  );

  /** Plays `path` on `device`; without a path, the file already open. */
  const cast = useCallback(
    async (device: Device, path?: string) => {
      setError(undefined);
      setLoading(true);
      setCasting(device);
      try {
        const opened = path ? await openFile(path) : undefined;
        const file = opened?.shared ?? media;
        if (!file) return;
        const problem = airPlayFormatProblem(file);
        if (device.kind === 'airplay' && problem) throw `AirPlay: ${problem}`;
        await castLoad(
          device,
          file,
          opened ? opened.track : subtitle,
          opened ? opened.start : position,
        );
      } catch (e) {
        showError(e);
        setCasting(undefined);
      } finally {
        setLoading(false);
      }
    },
    [media, openFile, position, showError, subtitle],
  );

  useEffect(() => {
    setAirPlayFile(
      media && !airPlayFormatProblem(media) ? media.url : undefined,
    );
  }, [media]);

  const isCasting = !!casting;
  useEffect(() => {
    keepAwake(isCasting).catch(showError);
  }, [isCasting, showError]);

  const connected = useRef(() => {});
  useEffect(() => {
    connected.current = () => {
      if (!casting && media) void cast(AIRPLAY);
    };
  });
  useEffect(() => watchAirPlay(setAirPlayFound, () => connected.current()), []);

  const openFromQueue = useCallback(
    (path: string) => void (casting ? cast(casting, path) : preview(path)),
    [casting, cast, preview],
  );

  const chooseSubtitle = useCallback(
    (track: number | null, labels: string[]) => {
      setSubtitle(track);
      subtitleLabel.current = track === null ? undefined : labels[track];
    },
    [],
  );

  const index = current === undefined ? -1 : files.indexOf(current);
  // Every tool stays in the menu, so it is clear which ones cannot be used now.
  const deviceOptions = (kind: 'chromecast' | 'dlna') => {
    const found = devices.filter(device => device.kind === kind);
    if (!found.length)
      return <option disabled>{KINDS[kind]}: nessuna TV trovata</option>;
    return found.map(({ id, name }) => (
      <option key={id} value={id}>
        {name} ({KINDS[kind]})
      </option>
    ));
  };

  const previousFile = files[index - 1];
  const nextFile = files[index + 1];

  const endCast = useCallback(
    (finished: boolean, time: number) => {
      if (finished && current) rememberTime(current, 0);
      if (finished && nextFile) return openFromQueue(nextFile);
      setPosition(finished ? 0 : time);
      setCasting(undefined);
    },
    [current, nextFile, openFromQueue],
  );

  // At every step, since the app may be closed at any time. Songs start over.
  const saveTime = useCallback(
    (time: number) => {
      if (current && fileType(current) === 'video') rememberTime(current, time);
    },
    [current],
  );

  const addFiles = useCallback(
    (paths: string[]) => {
      setError(undefined);
      const added = paths.filter(
        path => isSupported(path) && !files.includes(path),
      );
      if (!paths.some(isSupported))
        return setError(`Impossibile aprire: ${unsupported(paths)}`);
      if (!added.length) return;
      setFiles([...files, ...added]);
      if (!current && !loading) void preview(added[0]);
    },
    [files, current, loading, preview],
  );

  useEffect(() => {
    const unlisten = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === 'over') return;
      setDropping(payload.type === 'enter');
      if (payload.type === 'drop') addFiles(payload.paths);
    });
    unlisten.catch(showError);
    return () => void unlisten.then(stop => stop());
  }, [addFiles, showError]);

  const changeQueue = (next: string[]) => {
    setFiles(next);
    if (!current || next.includes(current)) return;
    // The open file was removed: move to the one that took its place.
    const replacement = next[Math.min(index, next.length - 1)];
    if (replacement) return void preview(replacement);
    setCurrent(undefined);
    setMedia(undefined);
  };

  const chooseTarget = (id: string) => {
    setTargetId(id);
    localStorage.setItem(TARGET_KEY, id);
  };

  const chooseFiles = async () => {
    try {
      const paths = await open({
        multiple: true,
        filters: [{ name: 'Video, musica e foto', extensions: SUPPORTED }],
      });
      if (paths?.length) addFiles(paths);
    } catch (e) {
      showError(e);
    }
  };

  /** Switches the audio track; while casting, goes on from the same point. */
  const prepare = async (track: number | null, speed?: number) => {
    setError(undefined);
    setWantedSpeed(undefined);
    setProgress(0);
    try {
      const prepared = await prepareAudio(
        track,
        speed !== undefined,
        setProgress,
      );
      if (!prepared) return;
      const { casting: device, subtitle: active } = latest.current;
      if (device) setLoading(true);
      setMedia(prepared);
      if (!device) return;
      try {
        const start = (await castStatus(device))?.time ?? 0;
        await castLoad(device, prepared, active, start);
        if (speed) await castControl(device, { speed });
      } catch (e) {
        setCasting(undefined);
        throw e;
      }
    } catch (e) {
      showError(e);
    } finally {
      setProgress(undefined);
      setLoading(false);
    }
  };

  const chooseAudio = (track: number) =>
    // The first track is the one TVs play from the original file.
    void prepare(track === 0 ? null : track);

  const offerSpeed = (speed: number) => {
    if (media?.audio.length && !media.stereo) setWantedSpeed(speed);
    else setError('La TV non può cambiare la velocità di questo file.');
  };

  const openSubtitle = async () => {
    setError(undefined);
    try {
      const path = await open({
        filters: [{ name: 'Sottotitoli', extensions: ['srt', 'vtt'] }],
      });
      if (!path || !media) return;
      const subtitles = await addSubtitle(path);
      setMedia({ ...media, subtitles });
      chooseSubtitle(subtitles.length - 1, subtitles);
    } catch (e) {
      showError(e);
    }
  };

  const target = useAirPlay ? undefined : (chosen ?? automatic);
  const automaticLabel = automatic
    ? `${automatic.name} (auto: ${KINDS[automatic.kind]})`
    : airPlay && 'AirPlay (auto)';

  const audioSelect = media && (
    <AudioSelect
      media={media}
      disabled={loading || progress !== undefined}
      onChange={chooseAudio}
    />
  );

  const preparation =
    progress !== undefined ? (
      <div className="notice">
        <label htmlFor="progress">Preparo il file…</label>
        <progress id="progress" value={progress} />
        <span className="percent">{Math.round(progress * 100)}%</span>
        <button onClick={() => void cancelPrepare()}>Annulla</button>
      </div>
    ) : (
      wantedSpeed !== undefined && (
        <div className="notice" role="status">
          <p>
            Con questo audio la TV non può cambiare velocità. Crust può
            prepararne una copia in stereo: intanto la visione continua.
          </p>
          <button onClick={() => setWantedSpeed(undefined)}>No, grazie</button>
          <button
            className="primary"
            onClick={() => void prepare(media?.prepared ?? 0, wantedSpeed)}
          >
            Prepara
          </button>
        </div>
      )
    );

  return (
    <main className={dropping ? 'dropping' : undefined}>
      <header>
        <img src={logo} alt="" />
        <h1>Crust</h1>
        <Select
          label="Trasmetti su"
          value={
            chosen?.id ??
            (useAirPlay && targetId === AIRPLAY.id ? AIRPLAY.id : AUTO)
          }
          disabled={!!casting}
          title={casting && 'Interrompi la trasmissione per cambiare TV'}
          onChange={chooseTarget}
        >
          <option value={AUTO}>{automaticLabel || 'Ricerca delle TV…'}</option>
          {deviceOptions('chromecast')}
          <option value={AIRPLAY.id} disabled={!airPlay}>
            AirPlay{problem && `: ${problem}`}
          </option>
          {deviceOptions('dlna')}
        </Select>
        {files.length > 0 && (
          <button onClick={() => void chooseFiles()}>
            <Icon name="plus" />
            Aggiungi
          </button>
        )}
      </header>

      {error && (
        <div role="alert" className="error">
          <span>{error}</span>
          <button onClick={() => setError(undefined)}>Chiudi</button>
        </div>
      )}

      <UpdateNotice
        blocked={
          casting
            ? 'Interrompi la trasmissione per aggiornare'
            : loading || progress !== undefined
              ? 'Attendi che il file sia pronto'
              : undefined
        }
        updating={updating}
        onUpdating={setUpdating}
        onError={showError}
      />

      {!automaticLabel && (
        <p className="hint">
          Se la TV non compare, controlla che sia accesa e sulla stessa rete e
          che il sistema consenta a Crust l’accesso alla rete locale.
        </p>
      )}

      {files.length ? (
        <Queue
          files={files}
          current={current}
          casting={!!casting}
          disabled={loading}
          onOpen={openFromQueue}
          onChange={changeQueue}
        />
      ) : (
        <>
          <section className="dropzone">
            <Icon name="add" />
            <h2>Trascina qui video, musica o foto</h2>
            <button className="primary" onClick={() => void chooseFiles()}>
              Scegli i file
            </button>
          </section>
          <History onOpen={path => addFiles([path])} onError={showError} />
        </>
      )}

      {media && (
        <section className="player" aria-label="Lettore">
          <Screen key={media.url} media={media} on={!!casting} />
          <p className="name">{media.name}</p>
          {casting && loading && (
            <p className="hint" role="status">
              Avvio su {deviceName(casting)}…
            </p>
          )}
          {casting && !loading && (
            <Remote
              device={casting}
              media={media}
              subtitle={subtitle}
              onSubtitle={track => chooseSubtitle(track, media.subtitles)}
              audio={casting.kind !== 'airplay' && audioSelect}
              onSpeedIgnored={offerSpeed}
              onPrevious={
                previousFile ? () => openFromQueue(previousFile) : undefined
              }
              onNext={nextFile ? () => openFromQueue(nextFile) : undefined}
              onEnd={endCast}
              onTime={saveTime}
              onError={showError}
            />
          )}
          {!casting && (
            <>
              <button
                className="primary action"
                disabled={loading || updating || (!target && !useAirPlay)}
                onClick={() => {
                  if (target) void cast(target);
                  else if (isAirPlayConnected()) void cast(AIRPLAY);
                  else showAirPlayMenu();
                }}
              >
                <Icon name={useAirPlay ? 'airplay' : 'tv'} />
                Trasmetti
              </button>
              {media.duration > 0 && (
                <>
                  <p className="hint">Scegli da dove iniziare</p>
                  <SeekBar
                    key={media.url}
                    media={media}
                    value={position}
                    duration={media.duration}
                    disabled={loading}
                    onCommit={async time => setPosition(time)}
                  />
                </>
              )}
              <div className="options">
                {audioSelect}
                {target?.kind === 'chromecast' &&
                  media.mime.startsWith('video/') && (
                    <SubtitleSelect
                      subtitles={media.subtitles}
                      value={subtitle}
                      disabled={loading}
                      onChange={track => chooseSubtitle(track, media.subtitles)}
                      onAdd={() => void openSubtitle()}
                    />
                  )}
              </div>
            </>
          )}
          {preparation}
        </section>
      )}
    </main>
  );
}

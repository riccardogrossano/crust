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
  KINDS,
  prepareAudio,
  shareFile,
  type Device,
  type MediaInfo,
} from './api';
import { AudioSelect } from './AudioSelect';
import { isSupported, SUPPORTED } from './files';
import { Icon } from './Icon';
import { Preview, type AirPlayVideo } from './Preview';
import { Queue } from './Queue';
import { Remote } from './Remote';
import { Screen } from './Screen';
import { Select } from './Select';
import { subtitleName } from './subtitles';

const AUTO = 'auto';
const AIRPLAY = 'airplay';
const ADD_SUBTITLE = 'add';
const TARGET_KEY = 'target';

export function App() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [targetId, setTargetId] = useState(
    () => localStorage.getItem(TARGET_KEY) ?? AUTO,
  );
  const [airPlay, setAirPlay] = useState(false);
  const video = useRef<AirPlayVideo>(null);

  const [files, setFiles] = useState<string[]>([]);
  const [current, setCurrent] = useState<string>();
  const [media, setMedia] = useState<MediaInfo>();
  const [subtitle, setSubtitle] = useState<number | null>(null);
  // Kept by name, so the next file of the queue uses the same language.
  const subtitleLabel = useRef<string>(undefined);

  const [casting, setCasting] = useState<Device>();
  const [loading, setLoading] = useState(false);
  /** From 0 to 1 while a stereo copy is being prepared. */
  const [progress, setProgress] = useState<number>();
  /** The speed the TV ignored, while asking whether to prepare a copy. */
  const [wantedSpeed, setWantedSpeed] = useState<number>();
  // Preparing takes long: what was on when it started may have changed.
  const latest = useRef({ casting, subtitle });
  useEffect(() => {
    latest.current = { casting, subtitle };
  });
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
  const useAirPlay = airPlay && (targetId === AIRPLAY || !devices.length);

  /** Shares one file of the queue, the only one the LAN can reach. */
  const openFile = useCallback(async (path: string) => {
    const shared = await shareFile(path);
    const match = shared.subtitles.indexOf(subtitleLabel.current ?? '?');
    const track = match < 0 ? null : match;
    setWantedSpeed(undefined);
    setMedia(shared);
    setSubtitle(track);
    setCurrent(path);
    return track;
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
        await castLoad(device, path ? await openFile(path) : subtitle);
      } catch (e) {
        showError(e);
        setCasting(undefined);
      } finally {
        setLoading(false);
      }
    },
    [openFile, showError, subtitle],
  );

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
  const previousFile = files[index - 1];
  const nextFile = files[index + 1];

  const endCast = useCallback(
    (finished: boolean) => {
      if (finished && nextFile) openFromQueue(nextFile);
      else setCasting(undefined);
    },
    [nextFile, openFromQueue],
  );

  const addFiles = useCallback(
    (paths: string[]) => {
      setError(undefined);
      const added = paths.filter(
        path => isSupported(path) && !files.includes(path),
      );
      if (!paths.some(isSupported)) return setError('Formato non supportato');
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
      const prepared = await prepareAudio(track, setProgress);
      if (!prepared) return;
      const { casting: device, subtitle: active } = latest.current;
      if (device) setLoading(true);
      setMedia(prepared);
      if (!device) return;
      try {
        const position = (await castStatus(device))?.time ?? 0;
        await castLoad(device, active, position);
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
    if (media?.audio.length && media.prepared === null) setWantedSpeed(speed);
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

  // Chromecast comes first in the list: it also offers speed and subtitles.
  const target = useAirPlay ? undefined : (chosen ?? devices[0]);
  const automatic = devices[0]
    ? `${devices[0].name} (auto: ${KINDS[devices[0].kind]})`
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
        <label htmlFor="progress">Preparo l’audio in stereo…</label>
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
            onClick={() => void prepare(0, wantedSpeed)}
          >
            Prepara
          </button>
        </div>
      )
    );

  return (
    <main className={dropping ? 'dropping' : undefined}>
      <header>
        <h1>Crust</h1>
        <Select
          label="Trasmetti su"
          value={
            chosen?.id ?? (useAirPlay && targetId === AIRPLAY ? AIRPLAY : AUTO)
          }
          disabled={!!casting || !automatic}
          title={casting && 'Interrompi la trasmissione per cambiare TV'}
          onChange={chooseTarget}
        >
          <option value={AUTO}>{automatic || 'Ricerca delle TV…'}</option>
          {devices.map(device => (
            <option key={device.id} value={device.id}>
              {device.name} ({KINDS[device.kind]})
            </option>
          ))}
          {airPlay && <option value={AIRPLAY}>AirPlay</option>}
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

      {!automatic && (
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
        <section className="dropzone">
          <Icon name="add" />
          <h2>Trascina qui video, musica o foto</h2>
          <button className="primary" onClick={() => void chooseFiles()}>
            Scegli i file
          </button>
        </section>
      )}

      {media && casting && (
        <section className="player now" aria-label="Lettore">
          <Screen key={media.url} media={media} />
          <p className="name">{media.name}</p>
          {loading ? (
            <p className="hint" role="status">
              Avvio su {casting.name} via {KINDS[casting.kind]}…
            </p>
          ) : (
            <Remote
              device={casting}
              isImage={media.mime.startsWith('image/')}
              subtitles={media.subtitles}
              subtitle={subtitle}
              onSubtitle={track => chooseSubtitle(track, media.subtitles)}
              audio={audioSelect}
              onSpeedIgnored={offerSpeed}
              onPrevious={
                previousFile ? () => openFromQueue(previousFile) : undefined
              }
              onNext={nextFile ? () => openFromQueue(nextFile) : undefined}
              onEnd={endCast}
              onError={showError}
            />
          )}
          {preparation}
        </section>
      )}

      {media && !casting && (
        <section className="player" aria-label="Anteprima">
          <Preview
            key={media.url}
            media={media}
            video={video}
            onAirPlay={setAirPlay}
          />
          <div className="send">
            <p className="name">{media.name}</p>
            {audioSelect}
            {target?.kind === 'chromecast' &&
              media.mime.startsWith('video/') && (
                <Select
                  label="Sottotitoli"
                  value={String(subtitle ?? '')}
                  disabled={loading}
                  onChange={value => {
                    if (value === ADD_SUBTITLE) void openSubtitle();
                    else
                      chooseSubtitle(
                        value === '' ? null : Number(value),
                        media.subtitles,
                      );
                  }}
                >
                  <option value="">Nessuno</option>
                  {media.subtitles.map((name, i) => (
                    <option key={i} value={i}>
                      {subtitleName(name)}
                    </option>
                  ))}
                  <option value={ADD_SUBTITLE}>Scegli un file…</option>
                </Select>
              )}
            <button
              className="primary"
              disabled={loading || (!target && !useAirPlay)}
              onClick={() =>
                target
                  ? void cast(target)
                  : video.current?.webkitShowPlaybackTargetPicker?.()
              }
            >
              <Icon name={useAirPlay ? 'airplay' : 'tv'} />
              Trasmetti
            </button>
          </div>
          {preparation}
        </section>
      )}
    </main>
  );
}

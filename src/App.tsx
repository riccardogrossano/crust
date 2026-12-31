import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open } from '@tauri-apps/plugin-dialog';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  addSubtitle,
  castLoad,
  getDevices,
  shareFile,
  type Device,
  type MediaInfo,
} from './api';
import { Icon } from './Icon';
import { Preview, type AirPlayVideo } from './Preview';
import { Remote } from './Remote';
import { Screen } from './Screen';
import { Select } from './Select';
import { subtitleName } from './subtitles';

const EXTENSIONS = [
  ...['mp4', 'm4v', 'mov', 'webm', 'mkv'],
  ...['mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg'],
  ...['jpg', 'jpeg', 'png', 'gif', 'webp'],
];

const AIRPLAY = 'airplay';
const ADD_SUBTITLE = 'add';

const isSupported = (path: string) =>
  EXTENSIONS.includes(path.split('.').pop()!.toLowerCase());

export function App() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [files, setFiles] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const [media, setMedia] = useState<MediaInfo>();
  const [subtitle, setSubtitle] = useState<number | null>(null);
  const [targetId, setTargetId] = useState<string>();
  const [airPlay, setAirPlay] = useState(false);
  const video = useRef<AirPlayVideo>(null);
  // Kept by name, so the next file of the queue uses the same language.
  const subtitleLabel = useRef<string>(undefined);
  const [casting, setCasting] = useState<Device>();
  const [loading, setLoading] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [error, setError] = useState<string>();

  const showError = useCallback((e: unknown) => setError(String(e)), []);

  useEffect(() => {
    const refresh = () => void getDevices().then(setDevices, showError);
    refresh();
    const timer = setInterval(refresh, 2000);
    return () => clearInterval(timer);
  }, [showError]);

  /** Shares one file of the queue, the only one the LAN can reach, and plays it on `device`. */
  const show = useCallback(
    async (queue: string[], position: number, device?: Device) => {
      setError(undefined);
      setLoading(true);
      setCasting(device);
      try {
        const shared = await shareFile(queue[position]);
        const match = shared.subtitles.indexOf(subtitleLabel.current ?? '?');
        const track = match < 0 ? null : match;
        setMedia(shared);
        setSubtitle(track);
        setFiles(queue);
        setIndex(position);
        if (device) await castLoad(device, track);
      } catch (e) {
        showError(e);
        setCasting(undefined);
      } finally {
        setLoading(false);
      }
    },
    [showError],
  );

  const chooseSubtitle = useCallback(
    (track: number | null, labels: string[]) => {
      setSubtitle(track);
      subtitleLabel.current = track === null ? undefined : labels[track];
    },
    [],
  );

  const endCast = useCallback(
    (finished: boolean) => {
      if (finished && index + 1 < files.length)
        void show(files, index + 1, casting);
      else setCasting(undefined);
    },
    [show, files, index, casting],
  );

  const canChoose = !casting && !loading;

  useEffect(() => {
    if (!canChoose) return;
    const unlisten = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type === 'over') return;
      setDropping(payload.type === 'enter');
      if (payload.type !== 'drop') return;
      const supported = payload.paths.filter(isSupported);
      if (supported.length) void show(supported, 0);
      else setError('Formato non supportato');
    });
    unlisten.catch(showError);
    return () => void unlisten.then(stop => stop());
  }, [canChoose, show, showError]);

  const cast = async (device: Device) => {
    setError(undefined);
    setLoading(true);
    setCasting(device);
    try {
      await castLoad(device, subtitle);
    } catch (e) {
      showError(e);
      setCasting(undefined);
    } finally {
      setLoading(false);
    }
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

  const chooseFiles = async () => {
    setError(undefined);
    try {
      const paths = await open({
        multiple: true,
        filters: [{ name: 'Video, musica e foto', extensions: EXTENSIONS }],
      });
      if (paths?.length) await show(paths, 0);
    } catch (e) {
      showError(e);
    }
  };

  const useAirPlay = airPlay && (targetId === AIRPLAY || !devices.length);
  const target = useAirPlay
    ? undefined
    : (devices.find(({ id }) => id === targetId) ?? devices[0]);

  const previous =
    index > 0 ? () => void show(files, index - 1, casting) : undefined;
  const next =
    index + 1 < files.length
      ? () => void show(files, index + 1, casting)
      : undefined;

  const title = media && (
    <div className="title">
      <p className="name">{media.name}</p>
      {files.length > 1 && (
        <span className="hint">
          {index + 1} di {files.length}
        </span>
      )}
    </div>
  );

  return (
    <main className={dropping ? 'dropping' : undefined}>
      <header>
        <h1>Crust</h1>
        {media && !casting && (
          <button disabled={loading} onClick={() => void chooseFiles()}>
            Cambia file
          </button>
        )}
      </header>

      {error && (
        <div role="alert" className="error">
          <span>{error}</span>
          <button onClick={() => setError(undefined)}>Chiudi</button>
        </div>
      )}

      {!media && (
        <section className="dropzone">
          <Icon name="add" />
          <h2>Trascina qui video, musica o foto</h2>
          <button
            className="primary"
            disabled={loading}
            onClick={() => void chooseFiles()}
          >
            Scegli i file
          </button>
        </section>
      )}

      {media && casting && (
        <section className="now">
          <Screen key={media.url} media={media} />
          {title}
          {loading ? (
            <p className="hint" role="status">
              Avvio su {casting.name}…
            </p>
          ) : (
            <Remote
              device={casting}
              isImage={media.mime.startsWith('image/')}
              subtitles={media.subtitles}
              subtitle={subtitle}
              onSubtitle={track => chooseSubtitle(track, media.subtitles)}
              onPrevious={previous}
              onNext={next}
              onEnd={endCast}
              onError={showError}
            />
          )}
        </section>
      )}

      {media && !casting && (
        <>
          <div className="heading">
            {title}
            {files.length > 1 && (
              <div className="transport">
                <button
                  className="round quiet"
                  aria-label="Precedente"
                  title="Precedente"
                  disabled={loading || !previous}
                  onClick={previous}
                >
                  <Icon name="previous" />
                </button>
                <button
                  className="round quiet"
                  aria-label="Successivo"
                  title="Successivo"
                  disabled={loading || !next}
                  onClick={next}
                >
                  <Icon name="next" />
                </button>
              </div>
            )}
          </div>
          <Preview
            key={media.url}
            media={media}
            video={video}
            onAirPlay={setAirPlay}
          />
          {(target || useAirPlay) && (
            <div className="send">
              {target && media.mime.startsWith('video/') && (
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
              <Select
                label="Trasmetti con"
                value={target?.id ?? AIRPLAY}
                disabled={loading}
                onChange={setTargetId}
              >
                {devices.map(device => (
                  <option key={device.id} value={device.id}>
                    Chromecast: {device.name}
                  </option>
                ))}
                {airPlay && <option value={AIRPLAY}>AirPlay</option>}
              </Select>
              <button
                className="primary"
                disabled={loading}
                onClick={() =>
                  target
                    ? void cast(target)
                    : video.current?.webkitShowPlaybackTargetPicker?.()
                }
              >
                <Icon name={target ? 'tv' : 'airplay'} />
                Trasmetti
              </button>
            </div>
          )}
        </>
      )}

      {!casting && devices.length === 0 && (
        <p className="hint">
          Ricerca dei Chromecast in rete… Se la TV non compare, controlla che
          sia accesa e sulla stessa rete e che il sistema consenta a Crust
          l’accesso alla rete locale.
        </p>
      )}
      {!media && devices.length > 0 && (
        <p className="hint">
          Pronto a trasmettere su {devices.map(({ name }) => name).join(', ')}.
        </p>
      )}
    </main>
  );
}

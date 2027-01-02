import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open } from '@tauri-apps/plugin-dialog';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import {
  addSubtitle,
  castControl,
  castLoad,
  castStatus,
  closeTorrents,
  keepAwake,
  KINDS,
  deviceName,
  enablePlaybackMenu,
  prepareAudio,
  shareFile,
  type Device,
  type MediaInfo,
} from './api';
import { AddMenu } from './AddMenu';
import { AudioSelect } from './AudioSelect';
import {
  fileType,
  isSupported,
  isTorrent,
  SUPPORTED,
  unsupported,
} from './files';
import { History } from './History';
import { useMenu } from './menu';
import { remember, rememberTime } from './recent';
import { Icon } from './Icon';
import { Queue } from './Queue';
import { Remote } from './Remote';
import { SeekBar } from './SeekBar';
import { Screen } from './Screen';
import { Unavailable } from './Select';
import { Settings } from './Settings';
import { SubtitleSelect } from './SubtitleSelect';
import { DownloadInfo, useDownload } from './Download';
import { Preparation } from './Preparation';
import { airPlayFormatProblem, TargetSelect, useTarget } from './Target';
import { Torrent } from './Torrent';
import { useUpdate } from './update';
import { UpdateNotice } from './UpdateNotice';
import {
  AIRPLAY,
  isAirPlayConnected,
  setAirPlayFile,
  showAirPlayMenu,
} from './airplay';
import logo from '../src-tauri/icons/icon.svg';
import { t } from './language';

/** How often the picture of the TV changes. */
const STILL_SECONDS = 30;

export function App() {
  const [files, setFiles] = useState<string[]>([]);
  const [current, setCurrent] = useState<string>();
  const [media, setMedia] = useState<MediaInfo>();
  /** Where to start from, in seconds. */
  const [position, setPosition] = useState(0);
  const [subtitle, setSubtitle] = useState<number | null>(null);
  // Kept by name, so the next file of the queue uses the same language.
  const subtitleLabel = useRef<string>(undefined);
  const sameSubtitle = useCallback(({ subtitles }: MediaInfo) => {
    const match = subtitles.indexOf(subtitleLabel.current ?? '?');
    return match < 0 ? null : match;
  }, []);

  const [casting, setCasting] = useState<Device>();
  const [loading, setLoading] = useState(false);
  /** From 0 to 1 while a copy is being prepared. */
  const [progress, setProgress] = useState<number>();
  /** The speed the TV ignored, while asking whether to prepare a copy. */
  const [wantedSpeed, setWantedSpeed] = useState<number>();
  // Preparing takes long: what was on when it started may have changed.
  const latest = useRef({ casting, subtitle, current });
  useEffect(() => {
    latest.current = { casting, subtitle, current };
  });
  /** The open window for torrents, with the file dropped on the app, if any. */
  const [torrent, setTorrent] = useState<{ dropped?: string }>();
  /** The torrent whose first part is on its way. */
  const [starting, setStarting] = useState<string>();
  /** The TV got the file before its subtitles were known. */
  const [unsent, setUnsent] = useState(false);
  /** What the TV shows, not at every second: each one is a frame to extract. */
  const [seen, setSeen] = useState({ time: 0, duration: 0 });
  const [dropping, setDropping] = useState(false);
  const [error, setError] = useState<string>();

  const showError = useCallback((e: unknown) => setError(String(e)), []);
  const update = useUpdate(showError);
  const [, renderAgain] = useReducer((times: number) => times + 1, 0);

  /** Shares one file of the queue, the only one the LAN can reach. */
  const openFile = useCallback(
    async (path: string) => {
      if (isTorrent(path)) setStarting(path);
      const shared = await shareFile(path).finally(() =>
        setStarting(undefined),
      );
      // Torrents are deleted in the end, so they leave no trace in the history.
      const start = isTorrent(path) ? 0 : remember(path);
      const track = sameSubtitle(shared);
      setWantedSpeed(undefined);
      setMedia(shared);
      setSeen({ time: 0, duration: 0 });
      setSubtitle(track);
      setCurrent(path);
      setPosition(start);
      return { shared, track, start };
    },
    [sameSubtitle],
  );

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
        setUnsent(false);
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
    enablePlaybackMenu(isCasting).catch(showError);
  }, [isCasting, showError]);

  const tv = useTarget(
    media,
    () => {
      if (!casting && media) void cast(AIRPLAY);
    },
    showError,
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
    (time: number, duration: number) => {
      if (!current || fileType(current) !== 'video') return;
      rememberTime(current, time);
      const step = Math.floor(time / STILL_SECONDS) * STILL_SECONDS;
      setSeen(old =>
        old.time === step && old.duration === duration
          ? old
          : { time: step, duration },
      );
    },
    [current],
  );

  const addFiles = useCallback(
    (paths: string[]) => {
      setError(undefined);
      const dropped = paths.find(path => /\.torrent$/i.test(path));
      if (dropped) return setTorrent({ dropped });
      const added = paths.filter(
        path => isSupported(path) && !files.includes(path),
      );
      if (!paths.some(isSupported))
        return setError(`${t('cannotOpen')}: ${unsupported(paths)}`);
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
    if (files.some(isTorrent) && !next.some(isTorrent))
      closeTorrents().catch(showError);
    if (!current || next.includes(current)) return;
    // The open file was removed: move to the one that took its place.
    const replacement = next[Math.min(index, next.length - 1)];
    if (replacement) return void preview(replacement);
    setCurrent(undefined);
    setMedia(undefined);
  };

  /** What is inside the file can be read only now. */
  const completeDownload = async () => {
    if (!current) return;
    try {
      const shared = await shareFile(current);
      if (latest.current.current !== current) return;
      setMedia(shared);
      if (latest.current.casting) return setUnsent(true);
      if (latest.current.subtitle === null) setSubtitle(sameSubtitle(shared));
    } catch (e) {
      showError(e);
    }
  };

  const download = useDownload(media, loading, () => void completeDownload());

  /** Sends `file` from the point the TV has reached. */
  const castAgain = async (
    device: Device,
    file: MediaInfo,
    track: number | null,
  ) => {
    setLoading(true);
    try {
      const start = (await castStatus(device))?.time ?? 0;
      await castLoad(device, file, track, start);
      setUnsent(false);
    } catch (e) {
      setCasting(undefined);
      throw e;
    }
  };

  /** This time with its subtitles. */
  const resend = async (track: number | null) => {
    if (!casting || !media) return;
    try {
      await castAgain(casting, media, track);
      chooseSubtitle(track, media.subtitles);
    } catch (e) {
      showError(e);
    } finally {
      setLoading(false);
    }
  };

  const chooseFiles = async () => {
    try {
      const paths = await open({
        multiple: true,
        filters: [
          {
            name: t('mediaFiles'),
            extensions: SUPPORTED,
          },
        ],
      });
      if (paths?.length) addFiles(paths);
    } catch (e) {
      showError(e);
    }
  };

  useMenu({ open: () => void chooseFiles() });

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
      setMedia(prepared);
      if (!device) return;
      await castAgain(device, prepared, active);
      if (!speed) return;
      await castControl(device, { speed }).catch(e => {
        setCasting(undefined);
        throw e;
      });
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
    else setError(t('speedRefused'));
  };

  const openSubtitle = async () => {
    setError(undefined);
    try {
      const path = await open({
        filters: [{ name: t('subtitles'), extensions: ['srt', 'vtt'] }],
      });
      if (!path || !media) return;
      const subtitles = await addSubtitle(path);
      setMedia({ ...media, subtitles });
      chooseSubtitle(subtitles.length - 1, subtitles);
    } catch (e) {
      showError(e);
    }
  };

  const audioSelect = media && (
    <AudioSelect
      media={media}
      disabled={loading || progress !== undefined}
      onChange={chooseAudio}
    />
  );

  const downloadInfo = current && download && download.done < 1 && (
    <DownloadInfo
      path={current}
      download={download}
      casting={!!casting}
      onError={showError}
    />
  );

  const updateBlocked = casting
    ? t('stopFirst')
    : loading || progress !== undefined
      ? t('waitReady')
      : undefined;

  return (
    <main className={dropping ? 'dropping' : undefined}>
      <aside>
        <header data-tauri-drag-region>
          <img src={logo} alt="" />
          <h1>Crust</h1>
        </header>
        {files.length > 0 && (
          <>
            <h2>{t('queue')}</h2>
            <Queue
              files={files}
              current={current}
              starting={starting}
              casting={!!casting}
              disabled={loading}
              onOpen={openFromQueue}
              onChange={changeQueue}
            />
            <AddMenu
              onFiles={() => void chooseFiles()}
              onTorrent={() => setTorrent({})}
            />
          </>
        )}
        <History
          queue={files}
          onOpen={path => addFiles([path])}
          onError={showError}
        />
      </aside>
      <div className="content">
        <header data-tauri-drag-region>
          <TargetSelect tv={tv} casting={!!casting} />
          <Settings
            update={update}
            blocked={updateBlocked}
            onLanguage={renderAgain}
          />
        </header>

        {error && (
          <div role="alert" className="error">
            <span>{error}</span>
            <button onClick={() => setError(undefined)}>{t('close')}</button>
          </div>
        )}

        {torrent && (
          <Torrent
            {...torrent}
            onClose={() => setTorrent(undefined)}
            onOpen={addFiles}
          />
        )}

        <UpdateNotice update={update} blocked={updateBlocked} />

        <Preparation
          progress={progress}
          offered={wantedSpeed !== undefined}
          onRefuse={() => setWantedSpeed(undefined)}
          onAccept={() => void prepare(media?.prepared ?? 0, wantedSpeed)}
        />

        {!tv.automaticLabel && <p className="hint">{t('noTvHelp')}</p>}

        {!files.length && (
          <section className="dropzone">
            <Icon name="add" />
            <h2>{t('dropHere')}</h2>
            <button className="primary" onClick={() => void chooseFiles()}>
              {t('chooseFiles')}
            </button>
            <p className="hint">{t('or')}</p>
            <button onClick={() => setTorrent({})}>{t('addTorrent')}</button>
          </section>
        )}

        {media && (
          <section
            className={`player ${fileType(media.name)}`}
            aria-label={t('player')}
          >
            <Screen
              key={media.url}
              media={media}
              on={!!casting}
              time={casting ? seen.time : position}
              duration={media.duration || seen.duration}
              parts={download?.parts}
            />
            <p className="name">{media.name}</p>
            {casting && loading && (
              <p className="hint" role="status">
                {t('startingOn')} {deviceName(casting)}…
              </p>
            )}
            {casting && !loading && (
              <Remote
                device={casting}
                media={media}
                parts={download?.parts}
                subtitle={subtitle}
                onResend={unsent ? track => void resend(track) : undefined}
                onSubtitle={track => chooseSubtitle(track, media.subtitles)}
                info={downloadInfo}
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
                  disabled={loading || update.updating || !tv.tool}
                  onClick={() => {
                    if (tv.target) void cast(tv.target);
                    else if (isAirPlayConnected()) void cast(AIRPLAY);
                    else showAirPlayMenu();
                  }}
                >
                  <Icon name={tv.tool === 'airplay' ? 'airplay' : 'tv'} />
                  {t('cast')}
                </button>
                {media.duration > 0 && (
                  <>
                    <p className="hint">{t('chooseStart')}</p>
                    <SeekBar
                      key={media.url}
                      media={media}
                      parts={download?.parts}
                      value={position}
                      duration={media.duration}
                      disabled={loading}
                      onCommit={async time => setPosition(time)}
                    />
                  </>
                )}
                <div className="options">
                  {audioSelect}
                  {tv.tool &&
                    media.mime.startsWith('video/') &&
                    (tv.tool === 'chromecast' ? (
                      <SubtitleSelect
                        subtitles={media.subtitles}
                        value={subtitle}
                        disabled={loading}
                        onChange={track =>
                          chooseSubtitle(track, media.subtitles)
                        }
                        onAdd={() => void openSubtitle()}
                      />
                    ) : (
                      <Unavailable
                        label={t('subtitles')}
                        reason={t('notWith', { tool: KINDS[tv.tool] })}
                      />
                    ))}
                </div>
              </>
            )}
            {!casting && downloadInfo}
          </section>
        )}
      </div>
    </main>
  );
}

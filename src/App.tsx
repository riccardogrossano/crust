import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open } from '@tauri-apps/plugin-dialog';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import {
  addSubtitle,
  cancelPrepare,
  castControl,
  castLoad,
  castStatus,
  closeTorrents,
  getDevices,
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
  isAirPlayFormat,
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
import { Select, Unavailable } from './Select';
import { Settings } from './Settings';
import { SubtitleSelect } from './SubtitleSelect';
import { DownloadSpeed, Torrent, useDownload, WholeFile } from './Torrent';
import { useUpdate } from './update';
import { UpdateNotice } from './UpdateNotice';
import {
  AIRPLAY,
  isAirPlayConnected,
  setAirPlayFile,
  showAirPlayMenu,
  watchAirPlay,
} from './airplay';
import logo from '../src-tauri/icons/icon.svg';
import { t } from './language';

const AUTO = 'auto';
/** How often the picture of the TV changes. */
const STILL_SECONDS = 30;
const TARGET_KEY = 'target';
const TARGET_NAME_KEY = 'targetName';

/** Why AirPlay cannot take a file, if so. */
const airPlayFormatProblem = (media: MediaInfo) => {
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

  /** Shares one file of the queue, the only one the LAN can reach. */
  const openFile = useCallback(async (path: string) => {
    if (isTorrent(path)) setStarting(path);
    const shared = await shareFile(path).finally(() => setStarting(undefined));
    // Torrents are deleted in the end, so they leave no trace in the history.
    const start = isTorrent(path) ? 0 : remember(path);
    const match = shared.subtitles.indexOf(subtitleLabel.current ?? '?');
    const track = match < 0 ? null : match;
    setWantedSpeed(undefined);
    setMedia(shared);
    setSeen({ time: 0, duration: 0 });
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
      const match = shared.subtitles.indexOf(subtitleLabel.current ?? '?');
      if (latest.current.subtitle === null && match >= 0) setSubtitle(match);
    } catch (e) {
      showError(e);
    }
  };

  const download = useDownload(media, loading, () => void completeDownload());

  /** Sends the file again from the same point, this time with its subtitles. */
  const resend = async (track: number | null) => {
    if (!casting || !media) return;
    setLoading(true);
    try {
      const start = (await castStatus(casting))?.time ?? 0;
      await castLoad(casting, media, track, start);
      chooseSubtitle(track, media.subtitles);
      setUnsent(false);
    } catch (e) {
      showError(e);
      setCasting(undefined);
    } finally {
      setLoading(false);
    }
  };

  const chooseTarget = (id: string) => {
    setTargetId(id);
    localStorage.setItem(TARGET_KEY, id);
    const name = devices.find(device => device.id === id)?.name;
    if (name) localStorage.setItem(TARGET_NAME_KEY, name);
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
      if (device) setLoading(true);
      setMedia(prepared);
      if (!device) return;
      try {
        const start = (await castStatus(device))?.time ?? 0;
        await castLoad(device, prepared, active, start);
        setUnsent(false);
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

  const target = useAirPlay || missing ? undefined : (chosen ?? automatic);
  const tool = useAirPlay ? 'airplay' : target?.kind;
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

  const downloadInfo = current && download && download.done < 1 && (
    <div className="download">
      {casting && (
        <WholeFile
          key={current}
          path={current}
          value={download.whole}
          onError={showError}
        />
      )}
      <DownloadSpeed download={download} />
    </div>
  );

  const preparation =
    progress !== undefined ? (
      <div className="notice">
        <label htmlFor="progress">{t('preparing')}</label>
        <progress id="progress" value={progress} />
        <span className="percent">{Math.round(progress * 100)}%</span>
        <button onClick={() => void cancelPrepare()}>{t('cancel')}</button>
      </div>
    ) : (
      wantedSpeed !== undefined && (
        <div className="notice" role="status">
          <p>{t('offerStereo')}</p>
          <button onClick={() => setWantedSpeed(undefined)}>
            {t('noThanks')}
          </button>
          <button
            className="primary"
            onClick={() => void prepare(media?.prepared ?? 0, wantedSpeed)}
          >
            {t('prepare')}
          </button>
        </div>
      )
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
          <Select
            label={t('castTo')}
            value={
              chosen || missing || (useAirPlay && targetId === AIRPLAY.id)
                ? targetId
                : AUTO
            }
            disabled={!!casting}
            title={casting && t('stopToChangeTv')}
            onChange={chooseTarget}
          >
            <option value={AUTO}>{automaticLabel || t('lookingForTvs')}</option>
            {missing && (
              <option value={targetId} disabled>
                {localStorage.getItem(TARGET_NAME_KEY) ?? 'TV'}
                {/* While casting, the remote already tells how it goes. */}
                {!casting && `: ${t('notAvailable')}`}
              </option>
            )}
            {deviceOptions('chromecast')}
            <option value={AIRPLAY.id} disabled={!airPlay}>
              AirPlay{problem && `: ${problem}`}
            </option>
            {deviceOptions('dlna')}
          </Select>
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

        {preparation}

        {!automaticLabel && <p className="hint">{t('noTvHelp')}</p>}

        {!files.length && (
          <section className="dropzone">
            <Icon name="add" />
            <h2>{t('dropHere')}</h2>
            <button className="primary" onClick={() => void chooseFiles()}>
              {t('chooseFiles')}
            </button>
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
                  disabled={
                    loading || update.updating || (!target && !useAirPlay)
                  }
                  onClick={() => {
                    if (target) void cast(target);
                    else if (isAirPlayConnected()) void cast(AIRPLAY);
                    else showAirPlayMenu();
                  }}
                >
                  <Icon name={useAirPlay ? 'airplay' : 'tv'} />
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
                  {tool &&
                    media.mime.startsWith('video/') &&
                    (tool === 'chromecast' ? (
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
                        reason={t('notWith', { tool: KINDS[tool] })}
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

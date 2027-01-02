import { open as chooseFile } from '@tauri-apps/plugin-dialog';
import { useEffect, useRef, useState } from 'react';
import {
  getDownload,
  getSenders,
  listTorrent,
  setWholeTorrent,
  type Download,
  type MediaInfo,
  type TorrentFile,
} from './api';
import { fileName, fileType, isSupported } from './files';
import { Icon } from './Icon';
import { currentLanguage, t } from './language';

const size = (bytes: number) => {
  const [value, unit] =
    bytes >= 1e9 ? [bytes / 1e9, 'GB'] : [bytes / 1e6, 'MB'];
  return `${value.toLocaleString(currentLanguage(), { maximumFractionDigits: 1 })} ${unit}`;
};

const WARNED_KEY = 'torrentWarning';

interface TorrentProps {
  /** A `.torrent` file dropped on the window, to be opened at once. */
  dropped?: string;
  onClose: () => void;
  onOpen: (paths: string[]) => void;
}

/** The window that turns a torrent into files for the queue. */
export function Torrent({ dropped, onClose, onOpen }: TorrentProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [link, setLink] = useState('');
  const [files, setFiles] = useState<TorrentFile[]>();
  const [warned, setWarned] = useState(
    () => localStorage.getItem(WARNED_KEY) === 'yes',
  );
  const [silence, setSilence] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const find = async (source: string) => {
    setError(undefined);
    setBusy(true);
    try {
      const found = await listTorrent(source);
      const usable = found.filter(({ path }) => isSupported(path));
      if (usable.length) setFiles(usable);
      else setError(t('noTorrentFiles'));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => dialog.current?.showModal(), []);

  // Nothing reaches the network before the warning.
  useEffect(() => {
    if (warned && dropped) void find(dropped);
  }, [warned, dropped]);

  const choose = async () => {
    try {
      const path = await chooseFile({
        filters: [{ name: 'Torrent', extensions: ['torrent'] }],
      });
      if (path) await find(path);
    } catch (e) {
      setError(String(e));
    }
  };

  const add = (paths: string[]) => {
    onOpen(paths);
    dialog.current?.close();
  };

  const accept = () => {
    if (silence) localStorage.setItem(WARNED_KEY, 'yes');
    setWarned(true);
  };

  if (!warned)
    return (
      <dialog
        ref={dialog}
        className="torrent"
        aria-labelledby="torrent"
        onClose={onClose}
      >
        <h2 id="torrent">{t('openTorrent')}</h2>
        <p>{t('torrentWarning')}</p>
        <p>{t('torrentPrivacy')}</p>
        <label className="check">
          <input
            type="checkbox"
            checked={silence}
            onChange={event => setSilence(event.target.checked)}
          />
          {t('dontAskAgain')}
        </label>
        <div className="row">
          <button onClick={() => dialog.current?.close()}>{t('cancel')}</button>
          <button className="primary" onClick={accept}>
            {t('continue')}
          </button>
        </div>
      </dialog>
    );

  return (
    <dialog
      ref={dialog}
      className="torrent"
      aria-labelledby="torrent"
      onClose={onClose}
    >
      <h2 id="torrent">{t('openTorrent')}</h2>
      {files ? (
        <ul className="queue">
          {files.map(({ path, size: bytes }) => (
            <li key={path}>
              <button className="open" onClick={() => add([path])}>
                <Icon name={fileType(path)} />
                <span>{fileName(path)}</span>
                <small>{size(bytes)}</small>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <form
          onSubmit={event => {
            event.preventDefault();
            void find(link);
          }}
        >
          <label>
            {t('magnetLink')}
            <input
              value={link}
              placeholder="magnet:?xt=…"
              spellCheck={false}
              autoComplete="off"
              disabled={busy}
              onChange={event => setLink(event.target.value)}
            />
          </label>
          <div className="row">
            <button type="button" disabled={busy} onClick={() => void choose()}>
              {t('chooseTorrentFile')}
            </button>
            <button
              className="primary"
              disabled={busy || !link.trim().startsWith('magnet:')}
            >
              {t('findFiles')}
            </button>
          </div>
        </form>
      )}
      {busy && (
        <p className="hint finding" role="status">
          <span className="spinner" />
          {t('findingFiles')}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="row">
        {files && files.length > 1 && (
          <button onClick={() => add(files.map(({ path }) => path))}>
            {t('addAll')}
          </button>
        )}
        <button onClick={() => dialog.current?.close()}>{t('close')}</button>
      </div>
    </dialog>
  );
}

/**
 * Follows the download of the open file, if it is still arriving. `onComplete` is called once the file is complete, and the app is not busy.
 */
export function useDownload(
  media: MediaInfo | undefined,
  busy: boolean,
  onComplete: () => void,
) {
  const [download, setDownload] = useState<Download>();
  const url = media?.downloading ? media.url : undefined;

  useEffect(() => {
    if (!url) return;
    let active = true;
    const refresh = () =>
      void getDownload().then(
        next => active && setDownload(next ?? undefined),
        console.warn,
      );
    refresh();
    const timer = setInterval(refresh, 1000);
    return () => {
      active = false;
      clearInterval(timer);
      setDownload(undefined);
    };
  }, [url]);

  const ready = !busy && !!download && download.done >= 1;
  const latest = useRef(onComplete);
  useEffect(() => {
    latest.current = onComplete;
  });
  useEffect(() => {
    if (ready) latest.current();
  }, [ready]);

  return download;
}

const receivingFrom = (count: number) =>
  count === 1
    ? t('receivingFromOne')
    : t('receivingFrom', { count: String(count) });

/** Next to the title of a file whose first part is on its way. */
export function Starting({ path }: { path: string }) {
  const [senders, setSenders] = useState(0);

  useEffect(() => {
    let active = true;
    const refresh = () =>
      void getSenders(path).then(
        count => active && setSenders(count),
        console.warn,
      );
    refresh();
    const timer = setInterval(refresh, 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [path]);

  return (
    <>
      <span
        className="spinner"
        role="status"
        aria-label={t('torrentStarting')}
        title={t('torrentStarting')}
      />
      <small>{receivingFrom(senders)}</small>
    </>
  );
}

export function DownloadSpeed({ download }: { download: Download }) {
  return (
    <>
      <span title={t('downloadSpeed')}>
        <Icon name="download" />
        {size(download.speed)}/s
      </span>
      <span>
        <Icon name="users" />
        {receivingFrom(download.senders)}
      </span>
    </>
  );
}

interface WholeFileProps {
  path: string;
  value: boolean;
  onError: (error: unknown) => void;
}

/** Without it, only what is about to be watched is downloaded. */
export function WholeFile({ path, value, onError }: WholeFileProps) {
  const [wanted, setWanted] = useState<boolean>();

  return (
    <label className="check" title={t('wholeFileHint')}>
      <input
        type="checkbox"
        checked={wanted ?? value}
        onChange={event => {
          const whole = event.target.checked;
          setWanted(whole);
          setWholeTorrent(path, whole).catch(e => {
            setWanted(undefined);
            onError(e);
          });
        }}
      />
      {t('wholeFile')}
    </label>
  );
}

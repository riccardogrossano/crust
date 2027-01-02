import { open as chooseFile } from '@tauri-apps/plugin-dialog';
import { useEffect, useRef, useState } from 'react';
import {
  getDownload,
  listTorrent,
  type Download,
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

export function TorrentWarning() {
  return (
    <>
      <p className="hint">{t('torrentWarning')}</p>
      <p className="hint">{t('torrentPrivacy')}</p>
    </>
  );
}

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

  useEffect(() => {
    dialog.current?.showModal();
    if (dropped) void find(dropped);
  }, [dropped]);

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
          <div>
            <TorrentWarning />
          </div>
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
        <p className="hint" role="status">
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

interface DownloadStatusProps {
  onComplete: () => void;
}

/** How far the download of the open file is. */
export function DownloadStatus({ onComplete }: DownloadStatusProps) {
  const [download, setDownload] = useState<Download>();

  useEffect(() => {
    const refresh = () =>
      void getDownload().then(
        next => setDownload(next ?? undefined),
        console.warn,
      );
    refresh();
    const timer = setInterval(refresh, 1000);
    return () => clearInterval(timer);
  }, []);

  const complete = !!download && download.done >= 1;
  const latest = useRef(onComplete);
  useEffect(() => {
    latest.current = onComplete;
  });
  useEffect(() => {
    if (complete) latest.current();
  }, [complete]);

  if (!download || complete) return null;
  return (
    <div className="notice">
      <label htmlFor="download">{t('downloadProgress')}</label>
      <progress
        id="download"
        value={download.done}
        title={t('downloadLimits')}
      />
      <span className="percent">{Math.floor(download.done * 100)}%</span>
      <span>
        {size(download.speed)}/s ·{' '}
        {t('peers', { count: String(download.peers) })}
      </span>
    </div>
  );
}

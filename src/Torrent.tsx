import { open as chooseFile } from '@tauri-apps/plugin-dialog';
import { useEffect, useRef, useState } from 'react';
import { listTorrent, type TorrentFile } from './api';
import { fileName, fileSize, fileType, isSupported } from './files';
import { Icon } from './Icon';
import { t } from './language';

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

  const warning = (
    <>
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
    </>
  );

  const search = (
    <>
      {files ? (
        <ul className="queue">
          {files.map(({ path, size: bytes }) => (
            <li key={path}>
              <button className="open" onClick={() => add([path])}>
                <Icon name={fileType(path)} />
                <span>{fileName(path)}</span>
                <small>{fileSize(bytes)}</small>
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
    </>
  );

  return (
    <dialog
      ref={dialog}
      className="torrent"
      aria-labelledby="torrent"
      onClose={onClose}
    >
      <h2 id="torrent">{t('openTorrent')}</h2>
      {warned ? search : warning}
    </dialog>
  );
}

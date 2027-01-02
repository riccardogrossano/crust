import { useEffect, useRef, useState } from 'react';
import {
  getDownload,
  getSenders,
  setWholeTorrent,
  type Download,
  type MediaInfo,
} from './api';
import { fileSize } from './files';
import { Icon } from './Icon';
import { t } from './language';
import { poll } from './poll';

/**
 * Follows the download of the open file, if it is still arriving. `onComplete` is called once the
 * file is complete, and the app is not busy.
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
    const stop = poll(
      getDownload,
      next => setDownload(next ?? undefined),
      console.warn,
    );
    return () => {
      stop();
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

  useEffect(
    () => poll(() => getSenders(path), setSenders, console.warn),
    [path],
  );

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

interface WholeFileProps {
  path: string;
  value: boolean;
  onError: (error: unknown) => void;
}

/** Without it, only what is about to be watched is downloaded. */
function WholeFile({ path, value, onError }: WholeFileProps) {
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

interface DownloadInfoProps {
  path: string;
  download: Download;
  casting: boolean;
  onError: (error: unknown) => void;
}

/** How the download of the open file goes. */
export function DownloadInfo({
  path,
  download,
  casting,
  onError,
}: DownloadInfoProps) {
  return (
    <div className="download">
      {casting && (
        <WholeFile
          key={path}
          path={path}
          value={download.whole}
          onError={onError}
        />
      )}
      <span title={t('downloadSpeed')}>
        <Icon name="download" />
        {fileSize(download.speed)}/s
      </span>
      <span>
        <Icon name="users" />
        {receivingFrom(download.senders)}
      </span>
    </div>
  );
}

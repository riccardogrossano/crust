import { useEffect, useState } from 'react';
import { fileName, fileType } from './files';
import { clearHistory, loadHistory, type Recent } from './recent';
import { clock } from './SeekBar';
import { Icon } from './Icon';
import { t } from './language';

interface HistoryProps {
  onOpen: (path: string) => void;
  onError: (error: unknown) => void;
}

export function History({ onOpen, onError }: HistoryProps) {
  const [recents, setRecents] = useState<Recent[]>([]);

  useEffect(() => {
    loadHistory().then(setRecents, onError);
  }, [onError]);

  if (!recents.length) return null;

  return (
    <section className="history" aria-labelledby="history">
      <div className="heading">
        <h2 id="history">{t('recent')}</h2>
        <button
          className="quiet"
          onClick={() => {
            clearHistory();
            setRecents([]);
          }}
        >
          {t('clear')}
        </button>
      </div>
      <ul className="queue">
        {recents.map(({ path, time }) => (
          <li key={path}>
            <button className="open" title={path} onClick={() => onOpen(path)}>
              <Icon name={fileType(path)} />
              <span>{fileName(path)}</span>
              {time > 0 && (
                <small>
                  {t('resumeFrom')} {clock(time)}
                </small>
              )}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

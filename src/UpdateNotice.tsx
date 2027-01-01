import { useState } from 'react';
import type { Update } from './update';
import { t } from './language';

interface UpdateNoticeProps {
  update: Update;
  /** Why it cannot be installed now, if so: the app restarts. */
  blocked?: string;
}

/** Shown only when there is a newer version. */
export function UpdateNotice({ update, blocked }: UpdateNoticeProps) {
  const [later, setLater] = useState(false);
  const { version, updating, progress, install } = update;

  if (updating)
    return (
      <div className="notice">
        <label htmlFor="update">
          {t('downloading', { version: version ?? '' })}
        </label>
        <progress id="update" value={progress} />
      </div>
    );
  if (!version || later) return null;

  return (
    <div className="notice" role="status">
      <p>{t('available', { version })}</p>
      <button onClick={() => setLater(true)}>{t('later')}</button>
      <button
        className="primary"
        disabled={!!blocked}
        title={blocked}
        onClick={() => void install()}
      >
        {t('update')}
      </button>
    </div>
  );
}

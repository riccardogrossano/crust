import { getVersion } from '@tauri-apps/api/app';
import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import { chooseLanguage, languageChoice, LANGUAGES, t } from './language';
import { useMenu } from './menu';
import { Select } from './Select';
import { TorrentWarning } from './Torrent';
import type { Update } from './update';

const AUTO = 'auto';

interface SettingsProps {
  update: Update;
  /** Why it cannot be installed now, if so. */
  blocked?: string;
  /** Whether the user wants to open torrents. */
  torrents: boolean;
  onTorrents: (on: boolean) => void;
  /** The whole page must render again. */
  onLanguage: () => void;
}

/** The button in the bar and its window, which the native menu opens too. */
export function Settings({
  update,
  blocked,
  torrents,
  onTorrents,
  onLanguage,
}: SettingsProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [current, setCurrent] = useState('');
  const [check, setCheck] = useState<'checking' | 'done' | 'failed'>();
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState<string>();
  const { version, updating } = update;

  useEffect(() => {
    getVersion().then(setCurrent, console.warn);
  }, []);

  const open = () => {
    setCheck(undefined);
    setChanged(false);
    setError(undefined);
    dialog.current?.showModal();
  };

  const look = async () => {
    setCheck('checking');
    try {
      await update.check();
      setCheck('done');
    } catch (e) {
      console.warn(e);
      setCheck('failed');
    }
  };

  useMenu({
    settings: open,
    update: () => {
      open();
      if (!updating) void look();
    },
  });

  const choose = async (value: string) => {
    setError(undefined);
    try {
      await chooseLanguage(value === AUTO ? null : value);
      setChanged(true);
      onLanguage();
    } catch (e) {
      setError(String(e));
    }
  };

  const status = () => {
    if (updating) return t('updating');
    if (check === 'checking') return t('checking');
    if (check === 'failed') return t('checkFailed');
    if (version) return t('available', { version });
    if (check === 'done') return t('upToDate');
    return t('checksAtStart');
  };

  return (
    <>
      <button
        className="round quiet"
        aria-label={t('settings')}
        title={t('settings')}
        onClick={open}
      >
        <Icon name="settings" />
      </button>
      <dialog ref={dialog} aria-labelledby="settings">
        <h2 id="settings">{t('settings')}</h2>
        <Select
          label={t('language')}
          value={languageChoice() ?? AUTO}
          onChange={value => void choose(value)}
        >
          <option value={AUTO}>{t('automatic')}</option>
          {LANGUAGES.map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </Select>
        {error && <p role="alert">{error}</p>}
        {changed && navigator.userAgent.includes('Mac') && (
          <p className="hint">{t('macTextsLater')}</p>
        )}
        <div className="setting">
          <label>
            <input
              type="checkbox"
              checked={torrents}
              aria-describedby="torrents"
              onChange={event => onTorrents(event.target.checked)}
            />
            {t('useTorrents')}
          </label>
          <div id="torrents">
            <TorrentWarning />
          </div>
        </div>
        <div className="version">
          <div>
            <h3>Crust {current}</h3>
            <p className="hint" role="status">
              {status()}
              {version && blocked && ` ${blocked}.`}
            </p>
          </div>
          {version && check !== 'checking' ? (
            <button
              className="primary"
              disabled={updating || !!blocked}
              onClick={() => {
                // The notice behind shows the progress.
                dialog.current?.close();
                void update.install();
              }}
            >
              {t('update')}
            </button>
          ) : (
            <button
              disabled={updating || check === 'checking'}
              onClick={() => void look()}
            >
              {t('check')}
            </button>
          )}
        </div>
        <button className="close" onClick={() => dialog.current?.close()}>
          {t('close')}
        </button>
      </dialog>
    </>
  );
}

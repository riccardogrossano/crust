import { fileName, fileType } from './files';
import { Icon } from './Icon';
import { t } from './language';
import { Starting } from './Download';

interface QueueProps {
  files: string[];
  current?: string;
  /** The one being made ready, if it takes long. */
  starting?: string;
  casting: boolean;
  disabled: boolean;
  onOpen: (path: string) => void;
  onChange: (files: string[]) => void;
}

export function Queue({
  files,
  current,
  starting,
  casting,
  disabled,
  onOpen,
  onChange,
}: QueueProps) {
  const move = (from: number, to: number) => {
    const next = [...files];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  };

  return (
    <ul className="queue" aria-label={t('queue')}>
      {files.map((path, i) => {
        const name = fileName(path);
        const active = path === current;
        return (
          <li key={path} className={active ? 'active' : undefined}>
            <button
              className="open"
              aria-current={active || undefined}
              disabled={disabled}
              onClick={() => onOpen(path)}
            >
              <Icon name={fileType(path)} />
              <span>{name}</span>
              {path === starting && <Starting path={path} />}
              {active && casting && <strong>{t('onAir')}</strong>}
            </button>
            <div className="actions">
              <button
                className="round quiet"
                aria-label={`${t('moveUp')} ${name}`}
                title={t('moveUp')}
                disabled={i === 0}
                onClick={() => move(i, i - 1)}
              >
                <Icon name="up" />
              </button>
              <button
                className="round quiet"
                aria-label={`${t('moveDown')} ${name}`}
                title={t('moveDown')}
                disabled={i === files.length - 1}
                onClick={() => move(i, i + 1)}
              >
                <Icon name="down" />
              </button>
              <button
                className="round quiet"
                aria-label={t('removeFile', { name })}
                title={t('remove')}
                disabled={disabled || (active && casting)}
                onClick={() => onChange(files.filter(file => file !== path))}
              >
                <Icon name="close" />
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

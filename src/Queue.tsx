import { fileName, fileType } from './files';
import { Icon } from './Icon';

interface QueueProps {
  files: string[];
  current?: string;
  casting: boolean;
  disabled: boolean;
  onOpen: (path: string) => void;
  onChange: (files: string[]) => void;
}

export function Queue({
  files,
  current,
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
    <ul className="queue" aria-label="Coda">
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
              {active && casting && <strong>In onda</strong>}
            </button>
            <div className="actions">
              <button
                className="round quiet"
                aria-label={`Sposta su ${name}`}
                title="Sposta su"
                disabled={i === 0}
                onClick={() => move(i, i - 1)}
              >
                <Icon name="up" />
              </button>
              <button
                className="round quiet"
                aria-label={`Sposta giù ${name}`}
                title="Sposta giù"
                disabled={i === files.length - 1}
                onClick={() => move(i, i + 1)}
              >
                <Icon name="down" />
              </button>
              <button
                className="round quiet"
                aria-label={`Togli ${name} dalla coda`}
                title="Togli dalla coda"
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

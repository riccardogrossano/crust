import { Icon } from './Icon';
import { t } from './language';

interface AddMenuProps {
  onFiles: () => void;
  onTorrent: () => void;
}

/** With nothing selected, so that the list has only the choices, and each one always counts. */
const reset = (select: HTMLSelectElement | null) => {
  if (select) select.selectedIndex = -1;
};

/** A row under the queue. The menu of the system lies over it, invisible until it opens. */
export function AddMenu({ onFiles, onTorrent }: AddMenuProps) {
  return (
    <div className="add">
      {t('add')}
      <Icon name="chevron" />
      <select
        ref={reset}
        aria-label={t('add')}
        onChange={({ currentTarget: select }) => {
          const choice = select.value;
          reset(select);
          if (choice === 'files') onFiles();
          else onTorrent();
        }}
      >
        <option value="files">{t('files')}</option>
        <option value="torrent">Torrent/Magnet</option>
      </select>
    </div>
  );
}

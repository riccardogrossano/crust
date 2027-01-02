import { cancelPrepare } from './api';
import { t } from './language';

interface PreparationProps {
  /** From 0 to 1 while a copy is being prepared. */
  progress?: number;
  /** Whether to ask if the user wants a copy whose speed can change. */
  offered: boolean;
  onRefuse: () => void;
  onAccept: () => void;
}

/** The notice about the copy of a file with another audio. */
export function Preparation({
  progress,
  offered,
  onRefuse,
  onAccept,
}: PreparationProps) {
  if (progress !== undefined)
    return (
      <div className="notice">
        <label htmlFor="progress">{t('preparing')}</label>
        <progress id="progress" value={progress} />
        <span className="percent">{Math.round(progress * 100)}%</span>
        <button onClick={() => void cancelPrepare()}>{t('cancel')}</button>
      </div>
    );
  if (!offered) return null;

  return (
    <div className="notice" role="status">
      <p>{t('offerStereo')}</p>
      <button onClick={onRefuse}>{t('noThanks')}</button>
      <button className="primary" onClick={onAccept}>
        {t('prepare')}
      </button>
    </div>
  );
}

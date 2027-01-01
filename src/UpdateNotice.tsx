import { useEffect, useState } from 'react';
import { checkUpdate, installUpdate } from './api';

interface UpdateNoticeProps {
  /** Why it cannot be installed now, if so: the app restarts. */
  blocked?: string;
  updating: boolean;
  onUpdating: (updating: boolean) => void;
  onError: (error: unknown) => void;
}

/** Shown only when there is a newer version. */
export function UpdateNotice({
  blocked,
  updating,
  onUpdating,
  onError,
}: UpdateNoticeProps) {
  const [version, setVersion] = useState<string | null>(null);
  const [progress, setProgress] = useState<number>();

  useEffect(() => {
    // Nobody asked for this check, so being offline is not an error to show.
    checkUpdate().then(setVersion, console.warn);
  }, []);

  if (!version) return null;

  const install = async () => {
    onUpdating(true);
    try {
      // The app restarts, so there is nothing to do afterwards.
      await installUpdate(setProgress);
    } catch (e) {
      onError(e);
      setProgress(undefined);
      onUpdating(false);
    }
  };

  return updating ? (
    <div className="notice">
      <label htmlFor="update">Scarico Crust {version}…</label>
      <progress id="update" value={progress} />
    </div>
  ) : (
    <div className="notice" role="status">
      <p>È disponibile Crust {version}.</p>
      <button onClick={() => setVersion(null)}>Più tardi</button>
      <button
        className="primary"
        disabled={!!blocked}
        title={blocked}
        onClick={() => void install()}
      >
        Aggiorna e riavvia
      </button>
    </div>
  );
}

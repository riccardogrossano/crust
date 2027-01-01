import { useCallback, useEffect, useState } from 'react';
import { checkUpdate, installUpdate } from './api';

/** The newer version, if any, and its installation. */
export function useUpdate(onError: (error: unknown) => void) {
  const [version, setVersion] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);
  const [progress, setProgress] = useState<number>();

  const check = useCallback(async () => {
    const found = await checkUpdate();
    setVersion(found);
    return found;
  }, []);

  useEffect(() => {
    // Nobody asked for this check, so being offline is not an error to show.
    check().catch(console.warn);
  }, [check]);

  const install = async () => {
    setUpdating(true);
    try {
      // The app restarts, so there is nothing to do afterwards.
      await installUpdate(setProgress);
    } catch (e) {
      onError(e);
      setProgress(undefined);
      setUpdating(false);
    }
  };

  return { version, updating, progress, check, install };
}

export type Update = ReturnType<typeof useUpdate>;

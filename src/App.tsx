import { open } from '@tauri-apps/plugin-dialog';
import { useCallback, useEffect, useState } from 'react';
import {
  castLoad,
  getDevices,
  shareFile,
  type Device,
  type MediaInfo,
} from './api';
import { Preview } from './Preview';
import { Remote } from './Remote';

const EXTENSIONS = [
  ...['mp4', 'm4v', 'mov', 'webm', 'mkv'],
  ...['mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg'],
  ...['jpg', 'jpeg', 'png', 'gif', 'webp'],
];

export function App() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [media, setMedia] = useState<MediaInfo>();
  const [casting, setCasting] = useState<Device>();
  const [loadingId, setLoadingId] = useState<string>();
  const [error, setError] = useState<string>();

  const showError = useCallback((e: unknown) => setError(String(e)), []);
  const endCast = useCallback(() => setCasting(undefined), []);

  useEffect(() => {
    const refresh = () => void getDevices().then(setDevices, showError);
    refresh();
    const timer = setInterval(refresh, 2000);
    return () => clearInterval(timer);
  }, [showError]);

  const chooseFile = async () => {
    setError(undefined);
    try {
      const path = await open({
        filters: [{ name: 'Video, musica e foto', extensions: EXTENSIONS }],
      });
      if (path) setMedia(await shareFile(path));
    } catch (e) {
      showError(e);
    }
  };

  const cast = async (device: Device) => {
    setError(undefined);
    setLoadingId(device.id);
    try {
      await castLoad(device);
      setCasting(device);
    } catch (e) {
      showError(e);
    } finally {
      setLoadingId(undefined);
    }
  };

  return (
    <main>
      <h1>Crust</h1>
      {error && (
        <div role="alert" className="row error">
          <span>{error}</span>
          <button onClick={() => setError(undefined)}>Chiudi</button>
        </div>
      )}
      {casting && media ? (
        <>
          <p className="name">{media.name}</p>
          <Remote
            device={casting}
            isImage={media.mime.startsWith('image/')}
            onEnd={endCast}
            onError={showError}
          />
        </>
      ) : (
        <>
          <button
            className="primary"
            disabled={!!loadingId}
            onClick={() => void chooseFile()}
          >
            {media ? 'Cambia file' : 'Scegli un file'}
          </button>
          {media && (
            <>
              <p className="name">{media.name}</p>
              <Preview key={media.url} media={media} />
            </>
          )}
          <h2>Chromecast</h2>
          {devices.length === 0 && (
            <p className="hint">
              Ricerca di dispositivi in rete… Se la TV non compare, controlla
              che sia accesa e sulla stessa rete e che il sistema consenta a
              Crust l’accesso alla rete locale.
            </p>
          )}
          {devices.map(device => (
            <button
              key={device.id}
              disabled={!media || !!loadingId}
              onClick={() => void cast(device)}
            >
              {loadingId === device.id
                ? `Avvio su ${device.name}…`
                : `Trasmetti su ${device.name}`}
            </button>
          ))}
        </>
      )}
    </main>
  );
}

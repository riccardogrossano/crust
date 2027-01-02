import {
  test as base,
  expect,
  type Locator,
  type Page,
} from '@playwright/test';
import type { Action, Device, Download, MediaInfo, Playback } from '../src/api';

/** What the page finds instead of the Rust side of the app. */
interface FakeTv {
  /** Files returned by the dialog. */
  files: string[];
  devices: Device[];
  /** Files deleted from the disk. */
  missing: string[];
  status: Playback | null;
  /** How many of the next status requests fail. */
  failures: number;
  /** Whether the audio in use lets the TV change speed. */
  speedWorks: boolean;
  calls: string[];
  awake: boolean;
  /** Whether the playback menu is on. */
  playbackMenu: boolean;
  /** The language chosen in the settings, if any. */
  language: string | null;
  /** The newer version on GitHub, if any. */
  update: string | null;
  /** Whether GitHub cannot be reached. */
  offline: boolean;
  /** Whether installing it fails. */
  updateFails: boolean;
  /** The torrent being downloaded, if any. */
  download: Download | null;
  /** The seconds of the frames asked for. */
  frames: number[];
  /** False when the app is not listening yet. */
  emit: (event: string, payload: unknown) => boolean;
}

interface Arguments {
  path: string;
  source: string;
  whole: boolean;
  paths: string[];
  options: { multiple?: boolean };
  device: { kind: string };
  action: Action;
  subtitle: number | null;
  start: number;
  track: number | null;
  time: number;
  on: boolean;
  stereo: boolean;
  event: string;
  eventId: number;
  choice: string | null;
  handler: number;
  onProgress: { toJSON: () => string };
}

declare global {
  interface Window {
    tv: FakeTv;
  }
}

function install() {
  const callbacks = new Map<number, (message: unknown) => void>();
  const listeners = new Map<number, { event: string; handler: number }>();
  let lastId = 0;
  let stopPreparing: (() => void) | undefined;

  const tv: FakeTv = {
    files: ['/x/a.mp4', '/x/b.mkv', '/x/c.jpg'],
    devices: [
      { id: 'cast', name: 'TV', kind: 'chromecast' },
      { id: 'dlna', name: 'TV', kind: 'dlna' },
    ],
    missing: [],
    status: {
      finished: false,
      paused: false,
      time: 65,
      duration: 600,
      volume: 0.3,
      muted: false,
      speed: 1,
    },
    failures: 0,
    speedWorks: true,
    calls: [],
    awake: false,
    playbackMenu: false,
    language: sessionStorage.getItem('language'),
    // Read at startup, so a test sets it and reloads the page.
    update: sessionStorage.getItem('update'),
    offline: false,
    updateFails: false,
    download: null,
    frames: [],
    emit: (event, payload) => {
      const found = [...listeners].filter(([, l]) => l.event === event);
      for (const [id, { handler }] of found)
        callbacks.get(handler)?.({ event, id, payload });
      return found.length > 0;
    },
  };
  window.tv = tv;

  const mediaInfo = (path: string): MediaInfo => {
    const name = path.split('/').pop()!;
    const downloading = path.startsWith('torrent:') && tv.download!.done < 1;
    const [kind, sample] = /jpg$/.test(name)
      ? ['image/jpeg', 'foto.jpg']
      : /mp3$/.test(name)
        ? ['audio/mpeg', 'film.mp4']
        : /mkv$/.test(name)
          ? ['video/x-matroska', 'missing.mkv']
          : ['video/mp4', 'film.mp4'];
    return {
      name,
      mime: kind,
      url: `/tests/media/${sample}?${name}`,
      duration: kind.startsWith('video/') ? 600 : 0,
      subtitles:
        name === 'a.mp4'
          ? ['en', 'it']
          : /mkv$/.test(name) && !downloading
            ? ['it']
            : [],
      audio:
        /mkv$/.test(name) && !downloading
          ? ['ita · AC3 5.1', 'eng · AC3 5.1']
          : [],
      prepared: null,
      stereo: false,
      downloading,
    };
  };
  let open = mediaInfo('/x/a.mp4');

  const prepare = ({ track, stereo, onProgress }: Arguments) => {
    const report = callbacks.get(Number(onProgress.toJSON().split(':').pop()));
    if (track === null) return { ...open };
    return new Promise<MediaInfo | null>(resolve => {
      let step = 0;
      const timer = setInterval(() => {
        report?.({ index: step, message: ++step / 10 });
        if (step < 10) return;
        clearInterval(timer);
        tv.speedWorks ||= stereo;
        resolve({
          ...open,
          url: `${open.url}-${track}`,
          prepared: track,
          stereo,
        });
      }, 100);
      stopPreparing = () => {
        clearInterval(timer);
        resolve(null);
      };
    });
  };

  const control = (action: Action) => {
    if (!tv.status || typeof action === 'string') {
      if (tv.status && action !== 'stop')
        tv.status = { ...tv.status, paused: action === 'pause' };
      return true;
    }
    if ('seek' in action) tv.status.time = action.seek;
    if ('volume' in action) tv.status.volume = action.volume;
    if ('mute' in action) tv.status.muted = action.mute;
    if (!('speed' in action)) return true;
    tv.status.speed = tv.speedWorks ? action.speed : 1;
    return tv.speedWorks || action.speed === 1;
  };

  const log = (command: string, a: Arguments) => {
    const details = [
      a.device?.kind,
      a.path,
      a.source,
      command === 'set_whole_torrent' && `whole=${a.whole}`,
      a.action && JSON.stringify(a.action),
      command === 'cast_load' && `subtitle=${a.subtitle} start=${a.start}`,
      command === 'prepare_audio' && `track=${a.track} stereo=${a.stereo}`,
    ];
    tv.calls.push([command, ...details.filter(Boolean)].join(' '));
  };

  const run = async (command: string, a: Arguments): Promise<unknown> => {
    switch (command) {
      case 'plugin:event|listen':
        listeners.set(++lastId, { event: a.event, handler: a.handler });
        return lastId;
      case 'plugin:event|unlisten':
        listeners.delete(a.eventId);
        return null;
      case 'set_language':
      case 'language':
        if (command === 'set_language') tv.language = a.choice;
        return {
          current:
            tv.language ?? (navigator.language === 'it-IT' ? 'it' : 'en'),
          choice: tv.language,
        };
      case 'enable_playback_menu':
        tv.playbackMenu = a.on;
        return null;
      case 'keep_awake':
        tv.awake = a.on;
        return null;
      case 'missing_files':
        return a.paths.filter(path => tv.missing.includes(path));
      case 'check_update':
        if (tv.offline) throw 'offline';
        return tv.update;
      case 'plugin:window|set_theme':
        return null;
      case 'plugin:app|version':
        return '1.2.3';
      case 'torrent_progress':
        return tv.download;
      case 'torrent_senders':
        return 3;
      case 'devices':
        return tv.devices;
      case 'cast_status':
        if (tv.failures > 0) {
          tv.failures--;
          throw 'Rete non disponibile';
        }
        return tv.status && { ...tv.status };
    }
    if (command === 'thumbnail') {
      tv.frames.push(Math.round(a.time));
      const image = await fetch('/tests/media/foto.jpg');
      return image.arrayBuffer();
    }
    log(command, a);
    switch (command) {
      case 'plugin:dialog|open':
        return a.options.multiple ? tv.files : '/x/altro.srt';
      case 'share_file':
        if (a.path.startsWith('torrent:') && tv.download!.done < 1)
          await new Promise(resolve => setTimeout(resolve, 400));
        return (open = mediaInfo(a.path));
      case 'list_torrent':
        if (!a.source.includes('btih')) throw 'Link non valido';
        tv.download = {
          done: 0.25,
          speed: 2_100_000,
          senders: 12,
          whole: false,
          parts: [
            [0, 0.3],
            [0.6, 0.7],
          ],
        };
        return ['1/uno.mp4', '2/due.mkv', '3/virus.exe'].map(name => ({
          path: `torrent:abc/${name}`,
          size: 1_500_000_000,
        }));
      case 'set_whole_torrent':
        if (tv.download) tv.download.whole = a.whole;
        return null;
      case 'close_torrents':
        tv.download = null;
        return null;
      case 'add_subtitle':
        return [...open.subtitles, 'altro.srt'];
      case 'prepare_audio':
        return prepare(a);
      case 'install_update':
        await new Promise(resolve => setTimeout(resolve, 300));
        if (tv.updateFails) throw 'Aggiornamento non riuscito';
        // The real app restarts.
        return new Promise(() => {});
      case 'cancel_prepare':
        return stopPreparing?.();
      case 'cast_load':
        await new Promise(resolve => setTimeout(resolve, 150));
        if (tv.status) tv.status = { ...tv.status, finished: false };
        return null;
      case 'cast_control':
        return control(a.action);
    }
  };

  Object.assign(window, {
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
    __TAURI_INTERNALS__: {
      metadata: {
        currentWindow: { label: 'main' },
        currentWebview: { label: 'main', windowLabel: 'main' },
      },
      transformCallback: (callback: (message: unknown) => void) => {
        callbacks.set(++lastId, callback);
        return lastId;
      },
      invoke: run,
    },
  });
}

export class App {
  readonly rows: Locator;
  readonly current: Locator;
  readonly error: Locator;

  constructor(readonly page: Page) {
    this.rows = page.locator('aside > .queue .open span');
    this.current = page.locator('.player .name');
    this.error = page.getByRole('alert');
  }

  button = (name: string) =>
    this.page.getByRole('button', { name, exact: true });
  menu = (label: string) =>
    this.page.getByRole('combobox', { name: label, exact: true });
  options = (label: string) => this.menu(label).locator('option');

  /** Changes what the TV does from now on. */
  set = (change: Partial<Omit<FakeTv, 'status' | 'emit'>>) =>
    this.page.evaluate(c => void Object.assign(window.tv, c), change);
  setStatus = (change: Partial<Playback> | null) =>
    this.page.evaluate(c => {
      window.tv.status =
        c && window.tv.status ? { ...window.tv.status, ...c } : null;
    }, change);

  /** macOS finds a TV, and later the user picks it from its menu. */
  findAirPlay = () =>
    this.page.locator('video').evaluate(video => {
      const found = new Event('webkitplaybacktargetavailabilitychanged');
      video.dispatchEvent(Object.assign(found, { availability: 'available' }));
      Object.assign(video, {
        webkitShowPlaybackTargetPicker: () => window.tv.calls.push('picker'),
      });
    });
  connectAirPlay = (connected: boolean) =>
    this.page.locator('video').evaluate((video, value) => {
      Object.defineProperty(video, 'webkitCurrentPlaybackTargetIsWireless', {
        configurable: true,
        value,
      });
      video.dispatchEvent(
        new Event('webkitcurrentplaybacktargetiswirelesschanged'),
      );
    }, connected);

  /** The commands sent since the last time. */
  calls = () => this.page.evaluate(() => window.tv.calls.splice(0));

  /** Chooses an item of the native menu, by its id in menu.rs. */
  menuItem = (id: string) =>
    expect
      .poll(() => this.page.evaluate(id => window.tv.emit('menu', id), id))
      .toBe(true);

  drop = (paths: string[]) =>
    expect
      .poll(() =>
        this.page.evaluate(
          paths =>
            window.tv.emit('tauri://drag-drop', {
              paths,
              position: { x: 1, y: 1 },
            }),
          paths,
        ),
      )
      .toBe(true);

  open = async (...files: string[]) => {
    if (files.length) await this.set({ files });
    await this.button('Scegli i file').click();
    await expect(this.button('Trasmetti')).toBeEnabled();
    await this.calls();
  };

  cast = async () => {
    await this.button('Trasmetti').click();
    await expect(this.button('Interrompi')).toBeEnabled();
    await expect(this.button('Pausa')).toBeEnabled();
  };

  rowAction = async (action: string, file: string) => {
    await this.page.locator('.queue li', { hasText: file }).hover();
    return this.button(action);
  };
}

export const test = base.extend<{ app: App }>({
  app: async ({ page }, use) => {
    await page.addInitScript(install);
    await page.goto('/');
    await use(new App(page));
  },
});

export { expect };

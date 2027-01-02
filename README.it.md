![Crust: video, musica e foto dal computer alla TV, via Chromecast, AirPlay e DLNA](docs/title.it.png)

[English](README.md) | **Italiano**

# Crust

[![Ultima versione](https://img.shields.io/github/v/release/riccardogrossano/crust?label=version&color=blue)](https://github.com/riccardogrossano/crust/releases/latest)
[![Test](https://github.com/riccardogrossano/crust/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/riccardogrossano/crust/actions/workflows/test.yml)
[![Build delle release](https://github.com/riccardogrossano/crust/actions/workflows/release.yml/badge.svg)](https://github.com/riccardogrossano/crust/actions/workflows/release.yml)
[![Licenza](https://img.shields.io/github/license/riccardogrossano/crust?color=blue)](LICENSE)

App desktop per trasmettere alla TV i video, la musica e le foto che hai sul computer, via Chromecast, AirPlay o DLNA.

Sviluppata e provata su macOS. Il codice è pensato anche per Windows e Linux, dove però non è ancora stata provata. L'interfaccia è in italiano, inglese, spagnolo, francese o tedesco, come il computer; puoi cambiare lingua nelle impostazioni.

## Download

Scarica l'ultima versione dalla [pagina delle release](https://github.com/riccardogrossano/crust/releases/latest):

| Sistema | File |
|---|---|
| Mac con chip Apple (M1 o successivi) | `aarch64.dmg` |
| Mac con chip Intel | `x64.dmg` |
| Windows | `x64-setup.exe` |
| Debian, Ubuntu | `.deb` |
| Fedora, openSUSE | `.rpm` |
| Altri sistemi Linux | `.AppImage` |

L'app non è firmata con un certificato a pagamento, quindi alla prima apertura il sistema mostra un avviso:

- **macOS:** prova ad aprire Crust una volta, poi vai in *Impostazioni di Sistema → Privacy e sicurezza* e scegli *Apri comunque*.
- **Windows:** scegli *Ulteriori informazioni → Esegui comunque*.

Computer e TV devono essere sulla stessa rete. Alla prima apertura macOS può chiedere l'accesso alla rete locale e le connessioni in entrata: vanno consentiti entrambi, altrimenti la TV non compare o non riceve il file.

La TV scarica il file dal computer, quindi Crust deve restare aperta. Quando la chiudi, si ferma anche la riproduzione.

## Funzioni

- **Coda:** aggiungi file dal pulsante o trascinandoli, riordinali e passa da uno all'altro anche durante la trasmissione. Video e musica avanzano da soli, le foto a mano.
- **Barra con i fotogrammi:** mostra il fotogramma sotto il puntatore, sia per andare avanti e indietro sia per scegliere da dove iniziare.
- **Recenti:** gli ultimi 20 file aperti, con il punto a cui eri arrivato nei video. I file che non esistono più spariscono da soli.
- **Sottotitoli:** file `.srt` e `.vtt` accanto al video (`film.srt`, `film.it.srt`), scelti a mano o incorporati nel video.
- **Lingua dell'audio e velocità:** si cambiano durante la visione, che riprende dallo stesso punto.
- **Chiaro o scuro:** segue il computer; puoi scegliere nelle impostazioni.
- **Tastiera:** durante la trasmissione, spazio per la pausa e frecce sinistra e destra per saltare di 10 secondi. Gli stessi comandi, e qualcuno in più, sono nel menu *Riproduzione*.
- **Schermo bloccato:** il computer non va in stop da solo mentre trasmette (su Linux serve systemd). Chiudere il coperchio interrompe comunque la trasmissione.
- **Torrent:** apri un link magnet o un file `.torrent` e guarda un video mentre si scarica. Vedi [Torrent](#torrent).
- **Aggiornamenti:** all'avvio Crust chiede a GitHub se c'è una versione più recente, e la installa solo se lo scegli. Puoi controllare anche in qualsiasi momento dal menu *Aiuto → Controlla aggiornamenti* o dalle impostazioni. Non invia altro.

## Torrent

**Usa solo file legali e sicuri:** opere libere, di pubblico dominio o che hai il diritto di scaricare, da fonti di cui ti fidi. Crust non controlla i contenuti: la responsabilità è tua.

- Chi partecipa allo stesso torrent vede il tuo indirizzo IP, come con qualsiasi app per torrent. Crust non lo nasconde.
- Crust scarica soltanto: non invia i file agli altri e non accetta connessioni da loro.
- Elenca solo video, musica e foto, e scarica circa 300 MB oltre il punto che guardi. Puoi scegliere di scaricare subito tutto il file, mentre guardi. I file occupano spazio sul disco e vengono cancellati quando chiudi Crust o quando nella coda non ci sono più torrent. Non compaiono tra i file recenti.
- Se pochi utenti inviano il file, la riproduzione può fermarsi ad aspettare, soprattutto dopo un salto. Sottotitoli incorporati e lingua dell'audio arrivano a file completo; i fotogrammi sulla barra, nei punti già scaricati.

## Cosa funziona con cosa

| | Chromecast | AirPlay | DLNA |
|---|---|---|---|
| Sistema | tutti | solo macOS | tutti |
| Video | sì | sì, tranne MKV e WebM | sì |
| Musica | sì | sì, tranne OGG | sì |
| Foto | sì | no | dipende dalla TV |
| Lingua dell'audio | sì | no | sì |
| Sottotitoli | sì | no | quelli incorporati, se la TV li gestisce |
| Velocità | sì | no | no |

La scelta automatica preferisce Chromecast, poi AirPlay, poi DLNA. Gli altoparlanti Google vengono scelti da soli solo per la musica. Nel menu puoi scegliere un altro dispositivo, e Crust lo ricorda: se non è disponibile lo dice, invece di usarne un altro.

I formati accettati sono MP4, M4V, MOV, WebM, MKV, MP3, M4A, AAC, FLAC, WAV, OGG, JPG, PNG, GIF e WebP. Il video non viene mai ricodificato, quindi la TV deve supportarne il formato: MP4 con H.264 e AAC è il più sicuro.

## Compilare dal codice

Servono Node.js, Rust 1.94 o successivo e i [requisiti di Tauri](https://tauri.app/start/prerequisites/).

```sh
npm install
npm run tauri dev     # sviluppo
npm run tauri build   # app installabile
```

Le app pubblicate contengono una versione ridotta di [FFmpeg](https://ffmpeg.org), con [dav1d](https://code.videolan.org/videolan/dav1d) per AV1. Serve per i fotogrammi sulla barra, i sottotitoli incorporati, la lingua dell'audio e la velocità dei file con audio che la TV non sa accelerare, come AC3. Un'app compilata come sopra usa il FFmpeg installato sul computer, se c'è. Per compilare e usare quello ridotto:

```sh
scripts/ffmpeg.sh     # servono meson, ninja, pkg-config e, su Intel, nasm
npm run tauri build -- --config '{"bundle":{"externalBin":["binaries/crust-ffmpeg","binaries/crust-ffprobe"]}}'
```

Per cambiare lingua o velocità Crust può creare una copia temporanea, grande circa quanto il video. La cancella quando apri un altro file o chiudi l'app.

## Test

```sh
npx playwright install webkit      # solo la prima volta
npm test                           # interfaccia, con una TV simulata
cd src-tauri && cargo test --lib   # codice Rust
```

## Come funziona

L'interfaccia è in React e TypeScript (`src/`), il resto in Rust con Tauri 2 (`src-tauri/src/`).

- `media.rs`: server HTTP da cui la TV scarica il file. Espone in rete solo il file aperto e i suoi sottotitoli, dietro un indirizzo casuale.
- `chromecast.rs`: ricerca dei dispositivi (mDNS) e comandi Google Cast.
- `dlna.rs`: ricerca dei dispositivi (SSDP) e comandi DLNA.
- `ffmpeg.rs`: tutto ciò che usa FFmpeg.
- `src/airplay.ts`: AirPlay, tramite il menu di sistema di macOS.

Le scelte tecniche e le prove fatte su una TV vera sono in [CLAUDE.md](CLAUDE.md).

## Licenza

Copyright © 2026-2027 Riccardo Grossano. Crust è software libero con licenza [GNU GPL 3.0](LICENSE) o successiva, e non ha alcuna garanzia: puoi usarlo, modificarlo e condividerlo, e chi riceve la tua versione deve poterne avere il codice con la stessa licenza.

L'app include le licenze delle librerie che usa, in `licenses.txt`.

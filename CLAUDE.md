# Crust

App desktop per trasmettere file locali (video, musica, foto) alla TV via Chromecast e AirPlay.
Tauri 2 + Rust, React 19 + TypeScript strict, senza librerie UI. Il nome unisce "cast" e "rust".

## Comandi

```sh
npm run tauri dev                              # sviluppo
npm run build                                  # typecheck + build frontend
npx tauri build --debug --bundles app          # Crust.app in src-tauri/target/debug/bundle/macos/
npx prettier@3 --check src index.html
cd src-tauri && cargo test --lib && cargo clippy --all-targets && cargo fmt --check
```

## Struttura

- `src-tauri/src/lib.rs`: comandi Tauri, stato condiviso, timeout di 20 s sulle chiamate Cast (bloccanti)
- `src-tauri/src/media.rs`: server HTTP da cui la TV scarica il file. Espone alla LAN solo l'ultimo file scelto, dietro un token casuale: non allargare questa superficie
- `src-tauri/src/chromecast.rs`: ricerca mDNS e comandi Google Cast (`rust_cast`)
- `src/api.ts`: unico punto che chiama `invoke`; i tipi rispecchiano le struct Rust
- `src/App.tsx`: scelta del file e lista dei dispositivi
- `src/Preview.tsx`: anteprima e AirPlay
- `src/Remote.tsx`: telecomando Chromecast, legge lo stato ogni secondo

## Scelte da conoscere

- **AirPlay** passa dal menu di sistema di WebKit (`webkitShowPlaybackTargetPicker`) sul tag `<video>`: solo macOS, niente foto. Nessun protocollo AirPlay in Rust.
- **Chromecast** apre una connessione nuova per ogni comando, così non serve l'heartbeat.
- La ricerca mDNS riparte ogni 10 s apposta: `mdns-sd` da sola allunga l'attesa fino a un'ora, e un permesso di rete dato in ritardo sembrerebbe inutile.
- `signingIdentity: "-"` in `tauri.conf.json` è necessario: senza, `Info.plist` non è legato alla firma e macOS non gestisce il permesso di rete locale.
- I file non vengono convertiti. WebKit e AirPlay non aprono gli MKV.

## Trappole

- L'app avviata dal terminale eredita i permessi di rete del terminale. Per verificare la ricerca dei dispositivi, aprire il bundle con `open`.
- `tauri-plugin-dialog` è fermo alla 2.8.0 e `tauri-plugin-fs` alla 2.7.0 in `Cargo.lock`: le versioni successive richiedono Rust 1.94 (installato: 1.93). `cargo update` li farebbe salire.
- I pacchetti npm `@tauri-apps/api` e `@tauri-apps/plugin-dialog` devono avere la stessa major.minor dei crate `tauri` e `tauri-plugin-dialog`.
- Se si sposta la cartella, cancellare `src-tauri/target`: contiene percorsi assoluti.

## Regole

- Prima di trasmettere sulla TV vera chiedere all'utente e controllare se c'è un'altra app in uso: l'invio la sostituisce. Leggere lo stato non disturba.
- Testi dell'interfaccia in italiano; commenti nel codice in inglese, solo per spiegare un perché.
- Nessuna libreria UI: HTML nativo e `src/App.css`. Non aggiungerne senza chiederlo. Named exports, nessun `any`, nessun `React.FC`.
- Elementi interattivi con testo visibile o `aria-label`.
- Le scorciatoie con un limite noto si segnano con `shortcut: <limite>, <quando cambiare>`.

## Stato al 31/12/2026

Provati su un Sony BRAVIA: invio Chromecast, pausa, salto, ripresa e stop (dal codice Rust, non dai pulsanti); AirPlay dall'app.

- Non provati: Windows, Linux, foto e musica su Chromecast.
- Da indagare: qualche comando Chromecast sembra rispondere lentamente, non si sa quale.
- Proposta, non ancora decisa: convertire gli MKV in MP4 temporanei con `ffmpeg`.
- Icona ancora quella standard di Tauri.

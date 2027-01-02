# Crust

App desktop per trasmettere file locali (video, musica, foto) alla TV via Chromecast, DLNA e AirPlay.
Tauri 2 + Rust, React 19 + TypeScript strict, senza librerie UI. Il nome unisce "cast" e "rust".

## Comandi

```sh
npm run tauri dev                              # sviluppo
npm run build                                  # typecheck + build frontend
npx tauri build --debug --bundles app          # Crust.app in src-tauri/target/debug/bundle/macos/
npm test                                       # test dell'interfaccia (la prima volta: npx playwright install webkit)
npx prettier@3 --check src tests scripts index.html
cd src-tauri && cargo test --lib && cargo clippy --all-targets && cargo fmt --check
```

## Pubblicare una versione

1. `npm version minor -m "chore: release %s"` (o `patch`): aggiorna `package.json`, l'unico posto da cui Tauri legge la versione, e crea il tag.
2. `git push --follow-tags`: `release.yml` crea una release in bozza con le versioni per Mac (Apple e Intel), Windows e Linux.
3. Controllare la bozza su GitHub e pubblicarla a mano.

Avviato a mano da GitHub, `release.yml` prova solo le build e non crea release. Le app non sono firmate con certificati a pagamento: macOS e Windows mostrano un avviso.

Gli aggiornamenti sono firmati con una chiave nostra: la parte pubblica è in `tauri.conf.json`, quella privata e la password nei segreti di GitHub `TAURI_SIGNING_PRIVATE_KEY` e `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. **Non cambiarla né perderla**: le app già installate rifiuterebbero ogni nuova versione.

## Struttura

- `scripts/licenses.mjs`: raccoglie le licenze delle librerie in `licenses.txt`, incluso nell'app a ogni `tauri build`. Si ferma se per una libreria non trova il testo
- `site/`: pagina di presentazione (HTML, CSS e poco JavaScript, in italiano e inglese), pubblicata da `pages.yml` su GitHub Pages. I link ai file seguono da soli l'ultima release
- `scripts/ffmpeg.sh`: compila la versione ridotta di FFmpeg (con dav1d per AV1) in `src-tauri/binaries`, con il solo necessario a `ffmpeg.rs`: un formato o filtro nuovo va aggiunto lì. Su GitHub lo esegue `.github/actions/ffmpeg`, che ne conserva il risultato finché lo script non cambia; `ffmpeg.yml` prepara quello per Windows, compilato su Linux. I nomi iniziano con `crust-` perché i pacchetti Linux li mettono in `/usr/bin`
- `src-tauri/src/lib.rs`: comandi Tauri, stato condiviso, timeout di 20 s sulle chiamate Cast (bloccanti)
- `src-tauri/src/media.rs`: server HTTP da cui la TV scarica il file. Espone alla LAN solo l'ultimo file scelto e i suoi sottotitoli, dietro un token casuale: non allargare questa superficie
- `src-tauri/src/update.rs`: aggiornamento dell'app; `src/update.ts` ne tiene lo stato, `src/UpdateNotice.tsx` è l'avviso in alto, `src/Settings.tsx` la finestra delle impostazioni (lingua e aggiornamenti), aperta dal pulsante in alto o dal menu
- `src-tauri/Info.plist` dichiara le lingue per i testi di macOS; le cartelle `src-tauri/*.lproj/` traducono la richiesta di accesso alla rete
- `src-tauri/src/restart.rs`: riavvio dopo un aggiornamento. Su macOS fa riaprire l'app dal sistema, altrimenti la finestra resta dietro alle altre
- `src-tauri/src/menu.rs`: menu nativo; manda l'id della voce alla pagina, che la esegue con `useMenu` (`src/menu.ts`). Spazio e frecce restano in `Remote.tsx`: come tasti del menu non arriverebbero più a pulsanti e cursori
- `src-tauri/tauri.release.conf.json`: usato solo da `release.yml`, perché creare i file per gli aggiornamenti richiede la chiave privata
- `src-tauri/src/torrent.rs`: torrent e magnet (`librqbit`); `src/Torrent.tsx` è la finestra per aprirli, con l'avviso legale; le parti già scaricate si vedono nella barra della posizione
- `src-tauri/src/device.rs`: tipi comuni a Chromecast e DLNA
- `src-tauri/src/dlna.rs`: ricerca SSDP e comandi UPnP (SOAP su HTTP, con `ureq`)
- `src-tauri/src/ffmpeg.rs`: tutto ciò che usa `ffmpeg`: prima quello dentro l'app (`crust-ffmpeg`, `crust-ffprobe`), poi quello installato; tracce, sottotitoli incorporati, copia con audio stereo
- `src-tauri/src/chromecast.rs`: ricerca mDNS e comandi Google Cast (`rust_cast`)
- `src/api.ts`: unico punto che chiama `invoke`; i tipi rispecchiano le struct Rust
- `src-tauri/src/*/tests.rs`: test Rust, un file per modulo
- `tests/`: test dell'interfaccia in WebKit; `tests/fake-tv.ts` sostituisce la parte Rust e la TV
- `src/App.tsx`: stato dell'app. Coda e file recenti (quelli non già in coda) nella colonna a sinistra; a destra TV e impostazioni, avvisi, poi il lettore (punto di partenza, o telecomando mentre si trasmette)
- `src/History.tsx`: file recenti, sempre nella colonna a sinistra; `src/recent.ts` li tiene in `localStorage` (20 al massimo) con il punto a cui si era arrivati nei video, salvato ogni secondo, e dimentica quelli che non esistono più
- `src/AddMenu.tsx`: menu per aggiungere file o torrent, sotto la coda
- `src/Queue.tsx`: elenco dei file, con riordino e rimozione; `src/files.ts`: formati supportati
- `src/SeekBar.tsx`: posizione nel video, con il fotogramma sopra il puntatore (`src/thumbnail.ts`)
- `src/airplay.ts`: AirPlay, tramite un elemento `<video>` invisibile
- `src/Remote.tsx`: telecomando per Chromecast, DLNA e AirPlay, legge lo stato ogni secondo
- `src/Target.tsx`: scelta della TV, automatica o dell'utente, e il suo menu
- `src/Download.tsx`: avanzamento di un torrent; `src/Preparation.tsx`: avviso sulla copia con un altro audio; `src/poll.ts`: richieste ripetute a intervalli
- `src/theme.ts`: aspetto chiaro o scuro, dal computer o scelto nelle impostazioni (`localStorage`); scrive `data-theme` su `<html>`, da cui `App.css` prende i colori, e lo dice anche alla finestra
- `src/Screen.tsx`: fotogramma di ciò che è sulla TV, uno nuovo ogni 30 s; `src/Icon.tsx`: icone SVG, stesso tratto per tutte
- `src/AudioSelect.tsx`: lingua dell'audio
- `src/Select.tsx`: menu a tendina; `src/subtitles.ts`: nome della lingua dal suffisso del file
- `src/Slider.tsx`: cursore per posizione e volume, invia il valore solo al rilascio

## Scelte da conoscere

- **AirPlay** passa dal menu di sistema di WebKit (`webkitShowPlaybackTargetPicker`) sul tag `<video>`: solo macOS, niente foto. Nessun protocollo AirPlay in Rust.
- **Chromecast** apre una connessione nuova per ogni comando, così non serve l'heartbeat. La connessione la crea `chromecast.rs` e non `rust_cast`, per attivare `TCP_NODELAY`: senza, sul BRAVIA ogni richiesta passa da circa 20 a 100 ms.
- **DLNA** usa il lettore della TV: utile per i file che Chromecast non apre. Niente velocità né sottotitoli da file. Alla fine il BRAVIA passa a `STOPPED` senza dire perché: `Remote.tsx` la riconosce se l'ultima posizione era negli ultimi 3 secondi. Una volta è rimasto "in riproduzione" oltre la fine, quindi `dlna.rs` confronta anche posizione e durata. Senza l'intestazione `DLNA_FEATURES` la TV rifiuta i salti.
- La ricerca mDNS riparte ogni 10 s apposta: `mdns-sd` da sola allunga l'attesa fino a un'ora, e un permesso di rete dato in ritardo sembrerebbe inutile.
- `signingIdentity: "-"` in `tauri.conf.json` è necessario: senza, `Info.plist` non è legato alla firma e macOS non gestisce il permesso di rete locale.
- **Sottotitoli e velocità** usano messaggi Cast grezzi (`broadcast_message`), perché `rust_cast` non li offre. I sottotitoli sono file `.srt`/`.vtt` accanto al video (`film.it.srt`), scelti a mano o incorporati; gli `.srt` diventano WebVTT al volo. Con AirPlay non ci sono.
- **Velocità**: con audio AC3 il BRAVIA accetta il comando e dichiara la nuova velocità, ma resta a 1×. Per questo `control` misura l'avanzamento per circa 4 s e, se non cambia, torna a 1× con un errore. Ogni `LOAD` riparte da 1×, altrimenti resta quella del file precedente.
- **Sottotitoli incorporati**: `ffmpeg` li estrae in una cartella temporanea appena si apre il file; quelli a immagini (PGS) sono esclusi. L'app aperta dal Finder non ha il PATH del terminale: per questo si cercano anche le cartelle di Homebrew.
- **Lingua dell'audio e velocità**: Chromecast usa sempre la prima traccia del file. `prepare_audio` crea una copia MKV con la sola traccia scelta: identica per cambiare lingua (pochi secondi), in AAC stereo solo per cambiare velocità o se la TV non la aprirebbe (80 s per un film di 2 h 52). Poi `App.tsx` riprende dallo stesso punto. Copie e sottotitoli stanno in `crust-media` nella cartella temporanea, svuotata all'avvio e alla chiusura. Non usare lì l'identificativo dell'app: è la cartella di WebKit.
- **Torrent**: sempre disponibili, ma prima compare l'avviso su legalità e IP visibile, finché l'utente non sceglie "Non chiedermelo più" (`torrentWarning` in `localStorage`). Prima dell'avviso niente deve raggiungere la rete: non toglierlo. Mai invio agli altri (`disable_upload`, nessuna connessione in entrata). Nella coda un file ha un indirizzo `torrent:hash/posizione/nome` al posto del percorso, ed è escluso dai recenti. `media.rs` lo serve mentre arriva, aspettando i pezzi mancanti; finché non è completo FFmpeg ne legge solo la durata (scritta all'inizio o alla fine, che si scaricano per primi) e i fotogrammi, poi `useDownload` lo fa riaprire, anche mentre si trasmette: indirizzo e posizione dei sottotitoli già noti alla TV non cambiano. I sottotitoli trovati allora la TV non li conosce: sceglierne uno rimanda il file dallo stesso punto. Di base si scarica un po' alla volta: nessun file selezionato, e `stay_ahead` legge dove manca il primo pezzo, fino a 300 MB oltre il punto raggiunto dalla TV. Con la casella sotto il telecomando si scarica subito tutto il file. Un file alla volta, in `crust-media`, cancellato quando la coda non ha più torrent o alla chiusura. Lo script delle licenze conosce Apache-2.0 e Zlib per queste librerie.
- **Dati in ritardo**: dopo un salto il BRAVIA aspetta almeno 30 s. Al `LOAD` invece chiude la connessione dopo circa 10 s e Crust darebbe errore: per questo di un torrent si scaricano prima inizio e fine (4 MB l'uno), e per riprendere da metà si parte da 0 e poi si salta.
- **Computer sveglio**: mentre si trasmette `awake.rs` impedisce lo stop per inattività e il rallentamento in background (con `backgroundThrottling` per i timer della pagina). Schermo spento e blocco non fermano nulla; il coperchio chiuso sì. Su Windows usa `SetThreadExecutionState`, su Linux `systemd-inhibit`, che blocca anche lo stop chiesto a mano; lì il rallentamento in background non è gestito.
- **Aggiornamenti**: un controllo all'avvio su `latest.json` dell'ultima release pubblicata, che se fallisce non mostra nulla, e uno a richiesta, che invece dice l'esito. Installare riavvia l'app, quindi è bloccato mentre si trasmette. Le bozze non contano finché non si pubblicano.
- **Alla chiusura** Crust ferma la TV, solo se sta ancora riproducendo il nostro file (`stop_ours`), e aspetta al massimo 4 s.
- **TV automatica**: Chromecast, poi AirPlay (se il formato lo permette), poi DLNA. Gli altoparlanti (Chromecast senza schermo, dal campo `ca` dell'annuncio mDNS) solo per la musica. Una scelta esplicita resta in `localStorage`: se quel dispositivo manca, il menu lo dice e non si trasmette altrove. Durante la trasmissione la coda resta sullo stesso dispositivo.
- **File che la TV non apre** (per esempio AAC 5.1): Chromecast accetta il `LOAD` e poi lo scarta come se fosse finito. `Remote.tsx` li riconosce perché la posizione non ha mai superato 0, mostra l'errore e ferma la coda.
- Il menu delle TV elenca sempre Chromecast, DLNA e AirPlay: quelli non utilizzabili sono spenti, con il motivo accanto. Lo stesso vale per sottotitoli, velocità e audio (`Unavailable` in `Select.tsx`).
- La coda sta solo nel frontend: ogni passaggio condivide un file alla volta. Avanza da sola solo a riproduzione completata, mai se la TV è passata ad altro; le foto avanzano solo a mano.
- **Nessun player nell'app**, per scelta. I fotogrammi li estrae `ffmpeg` uno alla volta (circa 0,1 s), senza file temporanei. Di un torrent a metà mostra solo quelli dei tratti scaricati: dove mancano i dati `ffmpeg` dà un fotogramma sbagliato, ma scrive sempre un errore, e allora si scarta. Il video non viene mai ricodificato.
- AirPlay prende solo ciò che macOS apre da sé: niente MKV, WebM, OGG, foto e copie preparate.

## Trappole

- L'app avviata dal terminale eredita i permessi di rete del terminale. Per verificare la ricerca dei dispositivi, aprire il bundle con `open`.
- Serve Rust 1.94 o successivo (installato: 1.101): lo richiede `tauri-plugin-dialog` 2.9.
- I pacchetti npm `@tauri-apps/api` e `@tauri-apps/plugin-dialog` devono avere la stessa major.minor dei crate `tauri` e `tauri-plugin-dialog`.
- Se si sposta la cartella, cancellare `src-tauri/target`: contiene percorsi assoluti.

## Regole

- Prima di trasmettere sulla TV vera chiedere all'utente e controllare se c'è un'altra app in uso: l'invio la sostituisce. Leggere lo stato non disturba.
- Ogni testo mostrato all'utente sta in `locales/`, un file per lingua (italiano, inglese, spagnolo, francese, tedesco), usato sia dalla pagina sia da Rust: nel codice c'è solo `t('chiave')` (`src/language.ts`, `language.rs`). Un testo nuovo va in tutti i file, e `cargo test` lo controlla. Una lingua nuova: il suo file, le liste in `language.ts` e `language.rs`, `Info.plist` e una cartella `.lproj` elencata in `tauri.conf.json`. La lingua è quella del computer, inglese se manca, oppure quella scelta nelle impostazioni, salvata nel file `language` della cartella di configurazione; cambiarla aggiorna subito pagina e menu. `t` va chiamata durante il render, mai in una costante del modulo: la lingua si carica dopo i moduli e può cambiare. I test sono in italiano, tranne `tests/english.spec.ts`; commenti nel codice in inglese, solo per spiegare un perché.
- Nessuna libreria UI: HTML nativo e `src/App.css`, con i colori nelle variabili in cima, una serie per il chiaro e una per lo scuro: un colore nuovo va in entrambe. Sul Mac la pagina arriva sotto i pulsanti della finestra (`titleBarStyle: Overlay`), quindi le barre in alto servono a trascinarla (`data-tauri-drag-region`). La dimensione della finestra si ricorda con `tauri-plugin-window-state`. L'accento ruggine è solo per l'azione principale, i cursori e il focus. Non aggiungerne senza chiederlo. Named exports, nessun `any`, nessun `React.FC`.
- Elementi interattivi con testo visibile o `aria-label`.
- Il README è in due lingue: `README.md` in inglese, `README.it.md` in italiano. Ogni modifica va fatta in entrambi.
- Le scorciatoie con un limite noto si segnano con `shortcut: <limite>, <quando cambiare>`.

## Stato al 02/01/2027

Provati su un Sony BRAVIA: invio Chromecast, pausa, salto, ripresa e stop (dal codice Rust, non dai pulsanti); AirPlay dall'app.

- App 0.2.0 provata dall'utente sul BRAVIA dall'interfaccia: esito positivo, senza dettagli sulle singole funzioni. Le voci qui sotto che dicono "solo con una TV simulata" sono precedenti.
- FFmpeg incluso (0.3.0): provato dall'utente sul BRAVIA dall'app per Mac Apple, esito positivo, senza dettagli sulle singole funzioni. Su 28 formati provati dalla riga di comando vanno tutti, AV1 compreso. Su Windows e Linux passano i test, ma nessuno ha ancora usato l'app.
- Provati sul BRAVIA dal codice Rust: volume, muto e fine riproduzione (che fa avanzare la coda). Pulsanti, coda e trascinamento provati solo con una TV simulata.
- Sottotitoli e velocità: provati sul BRAVIA dal codice Rust (la TV scarica i file e accetta i comandi; resa a schermo non verificata). I pulsanti e i salti di 10 secondi solo con una TV simulata.
- Provati sul BRAVIA dal codice Rust, con H.265 a 10 bit: copia stereo in un'altra lingua, ripresa dal punto, velocità sulla copia, sottotitoli incorporati (scaricati, resa a schermo non verificata), `stop_ours`. Dall'interfaccia solo con una TV simulata.
- AirPlay con l'elemento invisibile e il nostro telecomando: provato solo con eventi simulati.
- Torrent: provati dal codice Rust con *Sintel* (elenco, richieste parziali, 0 byte inviati, cancellazione) senza TV, e dall'utente sul BRAVIA dall'interfaccia, esito positivo, senza dettagli sulle singole funzioni. I tempi di attesa sono misurati sul BRAVIA con un video di prova bloccato apposta. Mai provati con pochi utenti o con AirPlay. Con DLNA, dopo la prova dell'utente il BRAVIA dichiarava `STOPPED` con `ERROR_OCCURRED`: causa da trovare.
- Non provati: Windows, Linux, foto e musica su Chromecast.
- Connessione Chromecast con `TCP_NODELAY`: provati sul BRAVIA dal codice Rust avvio, pausa, ripresa, salto e stop (0,2-0,4 s a comando, avvio circa 4 s).
- Stop impedito su Windows e Linux: mai provato su un computer vero.
- Aggiornamento provato su un Mac Apple con due versioni di prova e un server locale: installa, riavvia, rifiuta un file manomesso. Dalla 0.2.0 alla 0.2.1 provato dall'utente con la release vera, sullo stesso Mac. Mai provato su Windows, Linux e Mac Intel.
- Menu nativo: le voci che agiscono sulla pagina provate con eventi simulati; aspetto su Windows e Linux mai visto.
- Scorciatoie da tastiera (spazio e frecce, in `Remote.tsx`): provate solo con una TV simulata.
- DLNA: provati sul BRAVIA dal codice Rust con un MKV H.264/AAC avvio, pausa, salto, volume, muto, fine e passaggio da Chromecast. Pulsanti e coda solo con una TV simulata.
- Il BRAVIA riproduce bene anche un MKV H.265 1080p via Chromecast (audio e video confermati dall'utente).
- Icona: il sorgente è `src-tauri/icons/icon.svg`; `npx tauri icon src-tauri/icons/icon.svg` rigenera i formati (crea anche `android/`, `ios/` e `64x64.png`, che non servono).

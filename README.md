# Crust

App desktop (Tauri 2, Rust, React + TypeScript) per trasmettere file locali alla TV.

| | Video e musica | Foto | Piattaforma |
|---|---|---|---|
| Chromecast | sì | sì | tutte |
| DLNA | sì, anche MKV | dipende dalla TV | tutte |
| AirPlay | sì | no | solo macOS |

## Avvio

```sh
npm install
npm run tauri dev     # sviluppo
npm run tauri build   # app installabile
cd src-tauri && cargo test
```

Computer e TV devono essere sulla stessa rete. Alla prima apertura macOS può chiedere
l'accesso alla rete locale e le connessioni in entrata: vanno consentiti entrambi.

Con [FFmpeg](https://ffmpeg.org) installato (`brew install ffmpeg`) Crust legge anche i sottotitoli incorporati e può
cambiare lingua dell'audio e velocità dei file che la TV non gestisce. Senza, il resto funziona lo stesso.

## Come funziona

- `src-tauri/src/media.rs`: server HTTP che espone in rete solo l'ultimo file scelto, su un URL casuale. La TV scarica il file da qui, quindi l'app deve restare aperta.
- `src-tauri/src/dlna.rs`: ricerca dei dispositivi (SSDP) e comandi DLNA.
- `src-tauri/src/chromecast.rs`: ricerca dei dispositivi (mDNS) e comandi Google Cast.
- `src/Preview.tsx`: anteprima e AirPlay, tramite il menu di sistema di WebKit.

I file non vengono convertiti: il formato deve essere supportato dalla TV (MP4 H.264/AAC è il più sicuro).

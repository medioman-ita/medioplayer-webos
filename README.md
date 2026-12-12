<p align="center"><img src="tvplayer/img/logo.png" alt="MedioPlayer" width="260"></p>

<h1 align="center">MedioPlayer</h1>

<p align="center"><b>TV LG webOS · Android · Windows</b><br>
<a href="https://github.com/medioman-ita/MedioPlayer/releases/latest">⬇️ Scarica / Download — versione / version 1.0</a></p>

---

## 🇮🇹 Italiano

**MedioPlayer** è un lettore multimediale gratuito e senza pubblicità per **TV LG webOS**, **Android** (telefoni, tablet e TV) e **PC Windows**. Stessa interfaccia su tutti i dispositivi, pensata per telecomando, mouse e touch.

### Scarica
| File | Dispositivo |
|---|---|
| `MedioPlayer-1.0-webOS.ipk` | TV LG webOS (Homebrew Channel o Developer Mode) |
| `MedioPlayer-1.0.apk` | Android 5.0 o successivo |
| `MedioPlayer-Setup-1.0.exe` | Windows 10/11 a 64 bit |

### Funzioni
**Sorgenti**
- Chiavette e dischi USB, memoria del telefono e scheda SD, dischi e cartelle del PC
- Server **DLNA / UPnP** trovati automaticamente in rete locale
- **Jellyfin**, **Emby**, **Plex** (con ripresa dal punto in cui avevi lasciato) e **WebDAV** (NAS, Nextcloud…)
- **Flussi di rete**: URL HTTP/HTTPS, HLS (.m3u8), DASH (.mpd), playlist .m3u e .pls
- **IP TV**: liste di canali M3U/M3U8 con gruppi, loghi, cambio canale e **Canali preferiti**; legge HLS e MPEG-TS e le intestazioni richieste dalle liste (User-Agent, Referer)

**Riproduzione**
- "**Continua a guardare**" con ripresa dal punto interrotto e passaggio automatico al file successivo della cartella
- Coda di riproduzione, ripeti (uno / tutti), casuale, velocità da 0,5x a 2x, timer di spegnimento, salto a un punto preciso
- **Formato immagine** (adatta, riempi, ritaglia) che resta salvato per tutti i video
- Tracce audio multiple; sul PC anche audio **Dolby Digital (AC3), Dolby Digital Plus (E-AC3), DTS e TrueHD**, convertito al volo
- Anteprima video con audio nella navigazione (TV e PC)
- Apertura diretta dei file ("Apri con", doppio clic): parte subito e mette in coda il resto della cartella

**Sottotitoli**
- Esterni (.srt, .vtt, .ass) trovati da soli accanto al video, da server o da un indirizzo
- **Sottotitoli contenuti nei file MKV** su TV, PC e Android, con la **lingua riconosciuta automaticamente** anche quando il file non la indica
- La lingua scelta resta memorizzata e si riattiva negli episodi successivi
- **Aspetto personalizzabile**: dimensione, colore, posizione, sfondo e opacità dello sfondo; ritardo regolabile

**Android**
- Lettore basato su VLC: legge praticamente tutti i formati
- Luminosità (lato sinistro) e volume (lato destro) scorrendo in su e in giù, come in VLC
- Doppio tocco per andare avanti o indietro di 10 secondi

**PC Windows**
- Rotellina del mouse per il volume, doppio clic per lo schermo intero, tasto destro per tornare indietro
- Barra di avanzamento cliccabile e trascinabile

**In generale**
- Home personalizzabile: Preferiti, Canali preferiti e schede di "Sfoglia" spostabili a piacimento
- Cronologia, preferiti e impostazioni conservati anche dopo una reinstallazione o un aggiornamento
- **9 lingue**: italiano, inglese, tedesco, francese, portoghese, spagnolo, russo, cinese e giapponese, scelte automaticamente in base alla lingua del dispositivo

---

## 🇬🇧 English

**MedioPlayer** is a free, ad-free media player for **LG webOS TVs**, **Android** (phones, tablets and TVs) and **Windows PCs**. The same interface on every device, designed for remote control, mouse and touch.

### Download
| File | Device |
|---|---|
| `MedioPlayer-1.0-webOS.ipk` | LG webOS TVs (Homebrew Channel or Developer Mode) |
| `MedioPlayer-1.0.apk` | Android 5.0 or later |
| `MedioPlayer-Setup-1.0.exe` | Windows 10/11, 64-bit |

### Features
**Sources**
- USB sticks and drives, phone storage and SD card, PC drives and folders
- **DLNA / UPnP** servers found automatically on the local network
- **Jellyfin**, **Emby**, **Plex** (resuming where you left off) and **WebDAV** (NAS, Nextcloud…)
- **Network streams**: HTTP/HTTPS URLs, HLS (.m3u8), DASH (.mpd), .m3u and .pls playlists
- **IPTV**: M3U/M3U8 channel lists with groups, logos, channel switching and **Favourite channels**; plays HLS and MPEG-TS and honours the headers lists require (User-Agent, Referer)

**Playback**
- "**Continue watching**" resumes where you stopped and moves on to the next file in the folder
- Play queue, repeat (one / all), shuffle, speed from 0.5x to 2x, sleep timer, jump to a specific time
- **Picture format** (fit, fill, crop) remembered for every video
- Multiple audio tracks; on PC also **Dolby Digital (AC3), Dolby Digital Plus (E-AC3), DTS and TrueHD** audio, converted on the fly
- Video preview with sound while browsing (TV and PC)
- Open files directly ("Open with", double-click): playback starts at once and the rest of the folder is queued

**Subtitles**
- External (.srt, .vtt, .ass) found automatically next to the video, from servers or from an address
- **Subtitles embedded in MKV files** on TV, PC and Android, with **automatic language detection** even when the file doesn't say
- The chosen language is remembered and re-enabled for the next episodes
- **Customizable appearance**: size, colour, position, background and background opacity; adjustable delay

**Android**
- VLC-based player: plays virtually every format
- Brightness (left side) and volume (right side) by swiping up and down, like VLC
- Double-tap to skip 10 seconds forward or back

**Windows PC**
- Mouse wheel for volume, double-click for full screen, right-click to go back
- Clickable, draggable progress bar

**General**
- Customizable home: Favourites, Favourite channels and "Browse" cards can be rearranged freely
- History, favourites and settings are kept after reinstalling or updating
- **9 languages**: Italian, English, German, French, Portuguese, Spanish, Russian, Chinese and Japanese, chosen automatically from the device language

---

### Homebrew Channel (webOS)
Repository: `https://raw.githubusercontent.com/medioman-ita/MedioPlayer/main/repository/apps.json`

© 2026 medioman-ita — Tutti i diritti riservati / All rights reserved. Vedi / See [LICENSE](LICENSE).
Include / Includes hls.js, mpegts.js (Apache 2.0) e / and FFmpeg (LGPL/GPL, Windows).

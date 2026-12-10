# MedioPlayer

![MedioPlayer](tvplayer/img/logo.png)

Lettore multimediale per TV LG webOS, con interfaccia a schede in stile VLC per TV e i colori rosso e giallo del logo. Si installa e si aggiorna da **Homebrew Channel**.

## Funzioni
- **Archivio USB**: chiavette e dischi collegati alla TV, sottotitoli esterni caricati in automatico
- **Server multimediali**: DLNA/UPnP, Jellyfin, Emby, Plex, WebDAV (NAS, Nextcloud…), con ricerca automatica nella rete
- **Anteprima** di ogni file: copertina, informazioni (durata, dimensione, risoluzione) e anteprima video animata
- **Flussi di rete**: HTTP/HTTPS, HLS, DASH, playlist M3U e PLS
- Ripresa dal punto interrotto, coda di riproduzione, preferiti, cronologia
- Tracce audio, sottotitoli (SRT, VTT, ASS) con regolazione del ritardo, velocità, formato immagine, timer di spegnimento

I formati riproducibili dipendono dai decodificatori della TV.

## Installazione da Homebrew Channel
In Homebrew Channel → Impostazioni → Add repository:

```
https://raw.githubusercontent.com/medioman-ita/medioplayer-webos/main/repository/apps.json
```

## Pubblicare una versione
Creare una release con un tag `v*`: GitHub Actions crea l'`.ipk` e il manifest `com.conemedia.player.manifest.json` e li allega alla release. Poi aggiornare `repository/apps.json`.

/* MedioPlayer – lettore multimediale per TV LG webOS.
   ES5 puro, senza librerie: deve funzionare anche sui browser di webOS 3–6. */
(function () {
  'use strict';
  var VERSION = '1.4.2';
  var EP = Element.prototype;
  if (!EP.matches) EP.matches = EP.webkitMatchesSelector || EP.msMatchesSelector;
  if (!EP.closest) EP.closest = function (s) { var e = this; while (e && e.nodeType === 1) { if (e.matches(s)) return e; e = e.parentNode; } return null; };

  var $ = function (id) { return document.getElementById(id); };
  var v = $('video'), pv = null;
  var K = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13, BACK: 461, ESC: 27, BKSP: 8,
    PLAY: 415, PAUSE: 19, PLAYPAUSE: 10252, STOP: 413, FF: 417, RW: 412, RED: 403, GREEN: 404,
    YELLOW: 405, BLUE: 406, CH_UP: 33, CH_DOWN: 34, INFO: 457 };

  /* ================= Utilità ================= */
  function load(k, d) { try { var x = localStorage.getItem('mp_' + k); return x === null ? d : JSON.parse(x); } catch (e) { return d; } }
  function save(k, val) { try { localStorage.setItem('mp_' + k, JSON.stringify(val)); } catch (e) {} }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function fmt(t) {
    if (!isFinite(t) || t < 0) return '--:--';
    t = Math.floor(t); var h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  function sz(n) { if (!n) return ''; return n > 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : n > 1048576 ? Math.round(n / 1048576) + ' MB' : Math.round(n / 1024) + ' KB'; }
  function nameOf(u) { try { return decodeURIComponent(u.split('?')[0].split('/').pop()) || u; } catch (e) { return u; } }
  function extOf(n) { var m = /\.([a-z0-9]+)$/i.exec(n || ''); return m ? m[1].toLowerCase() : ''; }
  var RX_VIDEO = /^(mkv|mp4|m4v|mov|avi|webm|ts|m2ts|mts|mpg|mpeg|wmv|flv|3gp|vob|divx|xvid|ogv)$/;
  var RX_AUDIO = /^(mp3|aac|flac|wav|ogg|m4a|opus|wma|ac3|dts|alac|ape|aiff|mka)$/;
  var RX_IMAGE = /^(jpg|jpeg|png|gif|bmp|webp)$/;
  var RX_SUB = /^(srt|vtt|ass|ssa|sub)$/;
  function kindOf(n) { var e = extOf(n); return RX_VIDEO.test(e) ? 'video' : RX_AUDIO.test(e) ? 'audio' : RX_IMAGE.test(e) ? 'image' : RX_SUB.test(e) ? 'sub' : /^(m3u|m3u8|pls)$/.test(e) ? 'list' : 'video'; }
  var osdT;
  function osd(msg, ms) { var o = $('osd'); o.textContent = msg; o.classList.add('show'); clearTimeout(osdT); osdT = setTimeout(function () { o.classList.remove('show'); }, ms || 2200); }
  var spinN = 0;
  function spin(on) { spinN = Math.max(0, spinN + (on ? 1 : -1)); $('spinner').classList.toggle('hidden', !spinN); }
  function b64(s) { try { return btoa(unescape(encodeURIComponent(s))); } catch (e) { return btoa(s); } }
  function trimSlash(u) { return (u || '').replace(/\/+$/, ''); }
  var deviceId = load('devid', null); if (!deviceId) { deviceId = 'mp-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); save('devid', deviceId); }

  /* ================= Piattaforma ================= */
  // webOS (TV LG), desktop (Windows, Electron) oppure android (WebView con lettore libVLC)
  var PLATFORM = window.MPAndroid ? 'android' : window.mpDesktop ? 'desktop' : 'webos';
  var TOUCH = PLATFORM === 'android';
  document.documentElement.className += ' p-' + PLATFORM + (TOUCH ? ' touch' : '');

  /* ================= Stato ================= */
  var S = {
    servers: load('servers', []),      // server salvati: {id,type,name,url,token,userId,auth}
    history: load('history', []),      // {url,title,thumb,kind,pos,dur,ts,subs}
    favs: load('favs', []),
    settings: load('settings', { preview: !TOUCH, resume: true }),
    queue: [], qi: -1, loop: load('loop', 0), shuffle: load('shuf', false),
    stack: [], screen: 'home', proxyPort: 0, subDelay: 0, aspect: 0, sleepT: 0
  };

  /* ================= Servizio interno (Luna) ================= */
  var SVC = 'luna://com.conemedia.player.service/', bridges = [];
  // Android: il codice nativo risponde chiamando window.__mpCb(id, risultato)
  var nativeCbs = {}, nativeId = 0;
  window.__mpCb = function (id, res) { var f = nativeCbs[id]; delete nativeCbs[id]; if (f) f(res); };
  function androidCall(method, params, cb) {
    var id = String(++nativeId); nativeCbs[id] = cb;
    try { window.MPAndroid.call(id, method, JSON.stringify(params || {})); }
    catch (e) { delete nativeCbs[id]; cb({ returnValue: false, errorText: e.message }); }
  }
  var androidPrims = {
    http: function (o, cb) { androidCall('http', o, function (r) { cb(r && r.returnValue ? null : new Error((r && r.errorText) || 'errore di rete'), r); }); },
    udp: function (o, cb) { androidCall('udp', o, function (r) { cb((r && r.responses) || []); }); }
  };
  function nativeCall(method, params, cb, timeoutMs) {
    var done = false;
    function fin(r) { if (done) return; done = true; clearTimeout(t); cb(r || { returnValue: false, errorText: 'Risposta vuota' }); }
    var t = setTimeout(function () { fin({ returnValue: false, errorText: 'Il sistema non risponde' }); }, timeoutMs || 12000);
    if (PLATFORM === 'desktop') {
      window.mpDesktop.call(method, params || {}).then(fin, function (e) { fin({ returnValue: false, errorText: String(e && e.message || e) }); });
    } else if (/^(discover|dlnaBrowse|webdavList)$/.test(method) && window.MPNet) {
      window.MPNet[method](androidPrims, params || {}, fin);
    } else androidCall(method, params, fin);
  }
  function luna(method, params, cb, timeoutMs) {
    if (PLATFORM !== 'webos') return nativeCall(method, params, cb, timeoutMs);
    if (!window.PalmServiceBridge) return setTimeout(function () { cb({ returnValue: false, errorText: 'Funzione disponibile solo sulla TV' }); }, 0);
    var b = new PalmServiceBridge(), done = false;
    var t = setTimeout(function () { if (!done) { done = true; cb({ returnValue: false, errorText: 'Il servizio interno non risponde' }); } }, timeoutMs || 12000);
    b.onservicecallback = function (r) {
      if (done) return; done = true; clearTimeout(t);
      var i = bridges.indexOf(b); if (i >= 0) bridges.splice(i, 1);
      try { cb(JSON.parse(r)); } catch (e) { cb({ returnValue: false, errorText: 'Risposta non valida' }); }
    };
    bridges.push(b);
    b.call(SVC + method, JSON.stringify(params || {}));
  }
  var keepBridge = null;
  function startProxy() {
    if (PLATFORM === 'desktop') return luna('serve', {}, function (r) { if (r.port) S.proxyPort = r.port; });
    if (!window.PalmServiceBridge || keepBridge) return;
    keepBridge = new PalmServiceBridge();
    keepBridge.onservicecallback = function (r) { try { var j = JSON.parse(r); if (j.port) S.proxyPort = j.port; } catch (e) {} };
    keepBridge.call(SVC + 'serve', JSON.stringify({ subscribe: true }));
  }
  function api(method, u, headers, body, cb) {
    luna('http', { method: method, url: u, headers: headers || {}, body: body || undefined, timeout: 15000 }, function (r) {
      if (!r.returnValue) return cb(r.errorText || 'Errore di rete');
      if (r.status === 401 || r.status === 403) return cb('Accesso negato (' + r.status + ')');
      if (r.status >= 400) return cb('Errore del server (' + r.status + ')');
      var j = null; try { j = JSON.parse(r.text); } catch (e) {}
      cb(null, j, r.text);
    }, 20000);
  }

  /* ================= Sorgenti ================= */
  function serverById(id) { for (var i = 0; i < S.servers.length; i++) if (S.servers[i].id === id) return S.servers[i]; return null; }
  function saveServers() { save('servers', S.servers); }
  var TYPE_NAMES = { dlna: 'DLNA / UPnP', jellyfin: 'Jellyfin', emby: 'Emby', plex: 'Plex', webdav: 'WebDAV' };

  // Ogni nodo è serializzabile: {src, title, ...}. load(node, cb(err, items))
  var SRC = {};

  SRC.usbroot = function (node, cb) {
    luna('roots', {}, function (r) {
      if (!r.returnValue) return cb(r.errorText);
      if (!r.roots.length) return cb('Nessuna chiavetta USB o disco trovato. Collegalo alla TV e riprova.' + (r.debug && r.debug.length ? '\n(' + r.debug.join(' · ') + ')' : ''));
      cb(null, r.roots.map(function (x) { return { dir: true, name: x.name, icon: 'usb', node: { src: 'usb', path: x.path, title: x.name } }; }));
    });
  };
  SRC.usb = function (node, cb) {
    luna('list', { path: node.path }, function (r) {
      if (!r.returnValue) return cb(r.errorText);
      cb(null, r.items.map(function (x) {
        if (x.dir) return { dir: true, name: x.name, node: { src: 'usb', path: x.path, title: x.name } };
        var k = kindOf(x.name);
        var it = { name: x.name, kind: k, url: fileUrl(x.path), local: x.path, size: x.size, ext: extOf(x.name) };
        if (k === 'image') it.thumb = it.url;
        if (k === 'list') { it.dir = true; it.icon = 'playlistFile'; it.node = { src: 'm3ulocal', path: x.path, title: x.name }; }
        return it;
      }));
    });
  };
  SRC.m3ulocal = function (node, cb) {
    luna('readText', { path: node.path }, function (r) { if (!r.returnValue) return cb(r.errorText); cb(null, parsePlaylist(r.text, fileUrl(node.path))); });
  };
  SRC.m3uurl = function (node, cb) {
    api('GET', node.url, {}, null, function (err, j, text) { if (err) return cb(err); cb(null, parsePlaylist(text || '', node.url)); });
  };
  function fileUrl(p) {
    if (/^[A-Za-z]:[\\\/]/.test(p)) return 'file:///' + p.replace(/\\/g, '/').split('/').map(function (x, i) { return i ? encodeURIComponent(x) : x; }).join('/');
    return 'file://' + p.split('/').map(encodeURIComponent).join('/');
  }

  // Rete locale: ricerca automatica + server salvati
  SRC.netroot = function (node, cb) {
    luna('discover', {}, function (r) {
      var items = [], seen = {};
      S.servers.forEach(function (sv) { seen[sv.type + '|' + trimSlash(sv.url || sv.control)] = 1; });
      (r.servers || []).forEach(function (x) {
        var key = x.type + '|' + trimSlash(x.url || x.control); if (seen[key]) return; seen[key] = 1;
        items.push({ dir: true, name: x.name, sub: TYPE_NAMES[x.type] + ' · trovato in rete', icon: x.type === 'dlna' ? 'lan' : 'server', thumb: x.icon, found: x });
      });
      S.servers.forEach(function (sv) { items.push(serverItem(sv)); });
      items.push({ dir: true, name: 'Aggiungi server…', icon: 'add', action: addServerMenu });
      items.push({ dir: true, name: 'Cerca di nuovo', icon: 'refresh', action: function () { openNode(S.stack[S.stack.length - 1].node, true); } });
      if (!r.returnValue && !items.length) return cb(r.errorText);
      cb(null, items);
    }, 15000);
  };
  function serverItem(sv) {
    return { dir: true, name: sv.name, sub: TYPE_NAMES[sv.type], icon: sv.type === 'dlna' ? 'lan' : sv.type === 'webdav' ? 'cloud' : 'server', thumb: sv.icon, node: rootNodeFor(sv), server: sv };
  }
  function rootNodeFor(sv) {
    if (sv.type === 'dlna') return { src: 'dlna', sid: sv.id, id: '0', title: sv.name };
    if (sv.type === 'jellyfin' || sv.type === 'emby') return { src: 'jf', sid: sv.id, title: sv.name };
    if (sv.type === 'plex') return { src: 'plex', sid: sv.id, key: '/library/sections', title: sv.name };
    if (sv.type === 'webdav') return { src: 'dav', sid: sv.id, url: sv.url, title: sv.name };
  }
  function openFound(x) {
    if (x.type === 'dlna') { var sv = { id: 'dlna-' + (x.id || x.control), type: 'dlna', name: x.name, control: x.control, icon: x.icon }; if (!serverById(sv.id)) { S.servers.push(sv); saveServers(); } return openNode(rootNodeFor(sv)); }
    if (x.type === 'plex') return plexLogin({ url: x.url, name: x.name });
    return jfLogin({ type: x.type, url: x.url, name: x.name });
  }

  /* ---------- DLNA ---------- */
  SRC.dlna = function (node, cb) {
    var sv = serverById(node.sid); if (!sv) return cb('Server non trovato');
    var all = [];
    (function page(start) {
      luna('dlnaBrowse', { control: sv.control, id: node.id, start: start }, function (r) {
        if (!r.returnValue) return all.length ? cb(null, all) : cb(r.errorText + '\nIl server potrebbe essere spento o irraggiungibile.');
        r.items.forEach(function (x) {
          if (x.dir) all.push({ dir: true, name: x.name, thumb: x.thumb, sub: x.count ? x.count + ' elementi' : '', node: { src: 'dlna', sid: node.sid, id: x.id, title: x.name } });
          else all.push({ name: x.name, kind: x.kind, url: x.url, thumb: x.thumb, size: x.size, duration: x.duration, resolution: x.resolution,
            mime: x.mime, artist: x.artist, album: x.album, date: x.date, subs: (x.subs || []).map(function (u) { return { url: u, label: 'Sottotitoli del server' }; }) });
        });
        if (r.next && all.length < 3000) page(r.next); else cb(null, all);
      }, 20000);
    })(0);
  };

  /* ---------- Jellyfin / Emby ---------- */
  function jfBase(sv) { var b = trimSlash(sv.url); return sv.type === 'emby' && !/\/emby$/i.test(b) ? b + '/emby' : b; }
  function jfHeaders(sv) {
    var a = 'MediaBrowser Client="MedioPlayer", Device="LG webOS TV", DeviceId="' + deviceId + '", Version="' + VERSION + '"' + (sv.token ? ', Token="' + sv.token + '"' : '');
    var h = { 'X-Emby-Authorization': a, 'Authorization': a, 'Accept': 'application/json', 'Content-Type': 'application/json' };
    if (sv.token) { h['X-Emby-Token'] = sv.token; h['X-MediaBrowser-Token'] = sv.token; }
    return h;
  }
  function jfLogin(pre) {
    form((pre.type === 'emby' ? 'Emby' : 'Jellyfin') + ' – accesso', [
      { id: 'url', label: 'Indirizzo del server', value: pre.url || 'http://192.168.1.10:8096' },
      { id: 'user', label: 'Nome utente', value: '' },
      { id: 'pass', label: 'Password', type: 'password', value: '' }
    ], function (f) {
      var sv = { id: pre.type + '-' + Date.now(), type: pre.type, name: pre.name || f.url, url: trimSlash(f.url) };
      spin(true);
      api('POST', jfBase(sv) + '/Users/AuthenticateByName', jfHeaders(sv), JSON.stringify({ Username: f.user, Pw: f.pass, Password: f.pass }), function (err, j) {
        spin(false);
        if (err || !j || !j.AccessToken) return osd('Accesso non riuscito: ' + (err || 'risposta non valida'), 4000);
        sv.token = j.AccessToken; sv.userId = j.User.Id;
        if (j.ServerName && !pre.name) sv.name = j.ServerName;
        S.servers.push(sv); saveServers(); osd('Collegato a ' + sv.name);
        openNode(rootNodeFor(sv));
      });
    });
  }
  var JF_FOLDERS = /^(CollectionFolder|Folder|UserView|Series|Season|BoxSet|MusicAlbum|MusicArtist|Playlist|PhotoAlbum|Channel|ChannelFolderItem|ManualPlaylistsFolder)$/;
  SRC.jf = function (node, cb) {
    var sv = serverById(node.sid); if (!sv) return cb('Server non trovato');
    var base = jfBase(sv), q = 'api_key=' + sv.token;
    var u = node.parent ? base + '/Users/' + sv.userId + '/Items?ParentId=' + node.parent + '&SortBy=' + (node.sortIdx ? 'ParentIndexNumber,IndexNumber,SortName' : 'SortName') +
      '&Fields=MediaSources,Overview,ProductionYear,Path,ChildCount&ImageTypeLimit=1&EnableUserData=true'
      : base + '/Users/' + sv.userId + '/Views';
    api('GET', u, jfHeaders(sv), null, function (err, j) {
      if (err) return cb(err);
      var items = [];
      if (!node.parent) items.push({ dir: true, name: 'Continua a guardare', icon: 'history', node: { src: 'jfresume', sid: sv.id, title: 'Continua a guardare' } });
      (j.Items || []).forEach(function (x) { items.push(jfItem(sv, x)); });
      cb(null, items);
    });
  };
  SRC.jfresume = function (node, cb) {
    var sv = serverById(node.sid);
    api('GET', jfBase(sv) + '/Users/' + sv.userId + '/Items/Resume?Limit=40&Fields=MediaSources,Overview&MediaTypes=Video', jfHeaders(sv), null, function (err, j) {
      if (err) return cb(err); cb(null, (j.Items || []).map(function (x) { return jfItem(sv, x); }));
    });
  };
  function jfItem(sv, x) {
    var base = jfBase(sv), q = 'api_key=' + sv.token;
    var thumb = x.ImageTags && x.ImageTags.Primary ? base + '/Items/' + x.Id + '/Images/Primary?maxHeight=360&quality=85&' + q
      : x.SeriesId && x.SeriesPrimaryImageTag ? base + '/Items/' + x.SeriesId + '/Images/Primary?maxHeight=360&' + q
      : x.AlbumId && x.AlbumPrimaryImageTag ? base + '/Items/' + x.AlbumId + '/Images/Primary?maxHeight=360&' + q : '';
    var name = x.Name;
    if (x.Type === 'Episode' && x.IndexNumber !== undefined) name = (x.ParentIndexNumber !== undefined ? 'S' + x.ParentIndexNumber : '') + 'E' + x.IndexNumber + ' · ' + x.Name;
    if (x.IsFolder || JF_FOLDERS.test(x.Type)) return { dir: true, name: name, thumb: thumb, sub: x.ProductionYear || (x.ChildCount ? x.ChildCount + ' elementi' : ''),
      node: { src: 'jf', sid: sv.id, parent: x.Id, title: x.Name, sortIdx: /Series|Season|MusicAlbum/.test(x.Type) } };
    var audio = x.MediaType === 'Audio' || x.Type === 'Audio';
    var ms = x.MediaSources && x.MediaSources[0], subs = [], size = ms && ms.Size;
    if (ms && ms.MediaStreams) ms.MediaStreams.forEach(function (st) {
      if (st.Type === 'Subtitle' && (st.IsTextSubtitleStream || st.IsExternal))
        subs.push({ url: base + '/Videos/' + x.Id + '/' + ms.Id + '/Subtitles/' + st.Index + '/0/Stream.vtt?' + q, label: (st.DisplayTitle || st.Language || 'Sottotitoli') });
    });
    var url = audio ? base + '/Audio/' + x.Id + '/stream?static=true&' + q
      : base + '/Videos/' + x.Id + '/stream?static=true' + (ms ? '&MediaSourceId=' + ms.Id : '') + '&' + q;
    var resume = x.UserData && x.UserData.PlaybackPositionTicks ? x.UserData.PlaybackPositionTicks / 1e7 : 0;
    return { name: name, kind: audio ? 'audio' : 'video', url: url, thumb: thumb, size: size, duration: x.RunTimeTicks ? x.RunTimeTicks / 1e7 : 0,
      overview: x.Overview, year: x.ProductionYear, subs: subs, serverResume: resume, artist: (x.Artists || []).join(', '), album: x.Album,
      resolution: ms && ms.MediaStreams ? (function () { for (var i = 0; i < ms.MediaStreams.length; i++) if (ms.MediaStreams[i].Type === 'Video') return ms.MediaStreams[i].Width + 'x' + ms.MediaStreams[i].Height; return ''; })() : '',
      container: ms && ms.Container };
  }

  /* ---------- Plex ---------- */
  function plexHeaders(sv) { var h = { 'Accept': 'application/json', 'X-Plex-Client-Identifier': deviceId, 'X-Plex-Product': 'MedioPlayer', 'X-Plex-Version': VERSION, 'X-Plex-Platform': 'webOS' }; if (sv && sv.token) h['X-Plex-Token'] = sv.token; return h; }
  function plexLogin(pre) {
    form('Plex – accesso', [
      { id: 'url', label: 'Indirizzo del server', value: pre.url || 'http://192.168.1.10:32400' },
      { id: 'user', label: 'E-mail o nome utente Plex (vuoto se usi il token)', value: '' },
      { id: 'pass', label: 'Password (con verifica in due passaggi: password + codice)', type: 'password', value: '' },
      { id: 'token', label: 'Oppure: token Plex (X-Plex-Token)', value: '' }
    ], function (f) {
      var sv = { id: 'plex-' + Date.now(), type: 'plex', name: pre.name || 'Plex', url: trimSlash(f.url) };
      function finish(token) {
        sv.token = token;
        api('GET', sv.url + '/', plexHeaders(sv), null, function (err, j) {
          spin(false);
          if (err) return osd('Server Plex non raggiungibile: ' + err, 4000);
          if (j && j.MediaContainer && j.MediaContainer.friendlyName) sv.name = j.MediaContainer.friendlyName;
          S.servers.push(sv); saveServers(); osd('Collegato a ' + sv.name); openNode(rootNodeFor(sv));
        });
      }
      spin(true);
      if (f.token) return finish(f.token.trim());
      api('POST', 'https://plex.tv/api/v2/users/signin', (function () { var h = plexHeaders(); h['Content-Type'] = 'application/x-www-form-urlencoded'; return h; })(),
        'login=' + encodeURIComponent(f.user) + '&password=' + encodeURIComponent(f.pass), function (err, j) {
          if (err || !j || !j.authToken) { spin(false); return osd('Accesso a Plex non riuscito: ' + (err || 'controlla i dati'), 4000); }
          finish(j.authToken);
        });
    });
  }
  SRC.plex = function (node, cb) {
    var sv = serverById(node.sid); if (!sv) return cb('Server non trovato');
    var tok = 'X-Plex-Token=' + sv.token, key = node.key;
    api('GET', sv.url + key, plexHeaders(sv), null, function (err, j) {
      if (err) return cb(err);
      var mc = (j && j.MediaContainer) || {}, items = [];
      function abs(k) { return k.charAt(0) === '/' ? k : key.replace(/\/$/, '') + '/' + k; }
      function img(t) { return t ? sv.url + '/photo/:/transcode?width=480&height=480&minSize=1&upscale=1&url=' + encodeURIComponent(t) + '&' + tok : ''; }
      (mc.Directory || []).forEach(function (d) {
        var k = key === '/library/sections' ? '/library/sections/' + d.key + '/all' : abs(d.key);
        items.push({ dir: true, name: d.title, thumb: img(d.thumb || d.art), sub: d.type === 'movie' ? 'Film' : d.type === 'show' ? 'Serie TV' : d.type === 'artist' ? 'Musica' : '',
          node: { src: 'plex', sid: sv.id, key: k, title: d.title } });
      });
      (mc.Metadata || []).forEach(function (m) {
        if (/^(show|season|artist|album|collection|playlist)$/.test(m.type)) {
          return items.push({ dir: true, name: m.title, thumb: img(m.thumb), sub: m.year || (m.leafCount ? m.leafCount + ' elementi' : ''), node: { src: 'plex', sid: sv.id, key: abs(m.key), title: m.title } });
        }
        var media = m.Media && m.Media[0], part = media && media.Part && media.Part[0]; if (!part) return;
        var subs = [];
        (part.Stream || []).forEach(function (st) { if (st.streamType === 3 && st.key) subs.push({ url: sv.url + st.key + '?' + tok, label: st.displayTitle || st.language || 'Sottotitoli' }); });
        var name = m.type === 'episode' ? 'S' + m.parentIndex + 'E' + m.index + ' · ' + m.title : m.title;
        items.push({ name: name, kind: m.type === 'track' ? 'audio' : 'video', url: sv.url + part.key + '?' + tok, thumb: img(m.thumb || m.parentThumb || m.grandparentThumb),
          duration: (m.duration || 0) / 1000, size: part.size, overview: m.summary, year: m.year, subs: subs, serverResume: (m.viewOffset || 0) / 1000,
          resolution: media.width ? media.width + 'x' + media.height : '', container: media.container, artist: m.grandparentTitle, album: m.parentTitle });
      });
      cb(null, items);
    });
  };

  /* ---------- WebDAV ---------- */
  function addWebdav() {
    form('WebDAV – nuovo server', [
      { id: 'url', label: 'Indirizzo (es. http://nas.local:5005/video/)', value: 'http://' },
      { id: 'user', label: 'Nome utente (facoltativo)', value: '' },
      { id: 'pass', label: 'Password (facoltativa)', type: 'password', value: '' },
      { id: 'name', label: 'Nome da mostrare', value: 'Il mio NAS' }
    ], function (f) {
      var sv = { id: 'dav-' + Date.now(), type: 'webdav', name: f.name || f.url, url: f.url.replace(/\/?$/, '/'), auth: f.user ? b64(f.user + ':' + f.pass) : '' };
      S.servers.push(sv); saveServers(); openNode(rootNodeFor(sv));
    });
  }
  SRC.dav = function (node, cb) {
    var sv = serverById(node.sid); if (!sv) return cb('Server non trovato');
    luna('webdavList', { url: node.url, auth: sv.auth }, function (r) {
      if (!r.returnValue) return cb(r.errorText);
      cb(null, r.items.map(function (x) {
        if (x.dir) return { dir: true, name: x.name, node: { src: 'dav', sid: sv.id, url: x.url, title: x.name } };
        var k = kindOf(x.name), u = sv.auth ? proxied(x.url, sv.auth) : x.url;
        return { name: x.name, kind: k, url: u, size: x.size, thumb: k === 'image' ? u : '', ext: extOf(x.name) };
      }));
    }, 20000);
  };
  function proxied(u, auth) {
    if (PLATFORM === 'android') {
      if (!auth) return u;
      var up = ''; try { up = atob(auth); } catch (e) {}
      var i = up.indexOf(':');
      return u.replace(/^(https?:\/\/)/, '$1' + encodeURIComponent(up.slice(0, i)) + ':' + encodeURIComponent(up.slice(i + 1)) + '@');
    }
    return S.proxyPort ? 'http://127.0.0.1:' + S.proxyPort + '/p?u=' + encodeURIComponent(u) + (auth ? '&a=' + encodeURIComponent(auth) : '') : u; }

  /* ---------- Coda, preferiti, cronologia ---------- */
  SRC.queue = function (node, cb) { cb(null, S.queue.map(function (x, i) { var c = copy(x); c.qIndex = i; if (i === S.qi) c.sub = '▶ in riproduzione'; return c; })); };
  SRC.favs = function (node, cb) { cb(null, S.favs.map(copy)); };
  SRC.history = function (node, cb) { cb(null, S.history.map(function (h) { var c = copy(h); c.name = h.title; c.progress = h.dur ? h.pos / h.dur : 0; return c; })); };
  function favKey(it) { return it.node ? 'n:' + JSON.stringify(it.node) : 'u:' + it.url; }
  function isFavItem(it) { var k = favKey(it); return S.favs.some(function (f) { return favKey(f) === k; }); }
  function toggleFav(it) {
    var k = favKey(it), was = isFavItem(it);
    if (was) S.favs = S.favs.filter(function (f) { return favKey(f) !== k; });
    else S.favs.push(it.node ? { dir: true, name: it.name, thumb: it.thumb, icon: it.icon, sub: it.sub || (it.server ? TYPE_NAMES[it.server.type] : ''), node: it.node } : cleanItem(it));
    save('favs', S.favs); osd(was ? 'Tolto dai preferiti' : 'Aggiunto ai preferiti: lo trovi nella home, sopra "Sfoglia"');
    if (S.screen === 'home') renderHome(); else if (top() && top().node.src === 'favs') loadCurrent();
  }
  function copy(o) { var c = {}; for (var k in o) if (o.hasOwnProperty(k)) c[k] = o[k]; return c; }

  function addServerMenu() {
    panel('Aggiungi server', { items: [
      { label: 'Jellyfin', icon: 'server', fn: function () { jfLogin({ type: 'jellyfin' }); } },
      { label: 'Emby', icon: 'server', fn: function () { jfLogin({ type: 'emby' }); } },
      { label: 'Plex', icon: 'server', fn: function () { plexLogin({}); } },
      { label: 'WebDAV (NAS, Nextcloud…)', icon: 'cloud', fn: addWebdav },
      { label: 'DLNA / UPnP: compaiono da soli in "Rete locale"', icon: 'lan', fn: function () { openNode({ src: 'netroot', title: 'Rete locale' }); } }
    ] });
  }

  function parsePlaylist(text, base) {
    var out = [], title = null;
    function abs(u) { try { return new URL(u, base).href; } catch (e) { return u; } }
    if (/^\[playlist\]/im.test(text)) {
      var files = {}, titles = {};
      text.split(/\r?\n/).forEach(function (l) {
        var m = /^File(\d+)=(.*)$/i.exec(l); if (m) files[m[1]] = m[2].trim();
        m = /^Title(\d+)=(.*)$/i.exec(l); if (m) titles[m[1]] = m[2].trim();
      });
      Object.keys(files).forEach(function (k) { out.push({ name: titles[k] || nameOf(files[k]), url: abs(files[k]), kind: kindOf(files[k]) }); });
      return out;
    }
    var logo = '';
    text.split(/\r?\n/).forEach(function (l) {
      l = l.trim(); if (!l) return;
      if (l.indexOf('#EXTINF') === 0) { title = l.substring(l.lastIndexOf(',') + 1).trim(); var lg = /tvg-logo="([^"]+)"/.exec(l); logo = lg ? lg[1] : ''; return; }
      if (l[0] === '#') return;
      out.push({ name: title || nameOf(l), url: abs(l), kind: /\.(mp3|aac|flac|ogg|m4a|opus)(\?|$)/i.test(l) ? 'audio' : 'video', thumb: logo }); title = null; logo = '';
    });
    return out;
  }

  /* ================= Schermate ================= */
  function show(name) {
    ['home', 'browser', 'player'].forEach(function (s) { $(s).classList.toggle('hidden', s !== name); });
    S.screen = name;
    if (name !== 'browser') stopPreview();
  }

  function card(it) {
    var c = el('button', 'card f'), th = el('div', 'th');
    var icon = it.icon || (it.dir ? 'folder' : it.kind === 'audio' ? 'music' : it.kind === 'image' ? 'image' : it.kind === 'sub' ? 'subs' : 'movie');
    th.innerHTML = svgIcon(icon);
    if (it.thumb) { var im = new Image(); im.onerror = function () { if (im.parentNode) im.parentNode.removeChild(im); }; im.src = it.thumb; th.appendChild(im); }
    if (it.progress > 0) { var pg = el('div', 'pg'), i = el('i'); i.style.width = Math.min(100, it.progress * 100) + '%'; pg.appendChild(i); th.appendChild(pg); }
    if (it.badge) th.appendChild(el('div', 'badge', it.badge));
    c.appendChild(th);
    c.appendChild(el('div', 'lbl', it.name || it.label));
    var sub = it.sub || (it.dir ? '' : [it.duration ? fmt(it.duration) : '', sz(it.size), it.ext ? it.ext.toUpperCase() : ''].filter(Boolean).join(' · '));
    if (sub) c.appendChild(el('div', 'sub', String(sub)));
    c._it = it;
    return c;
  }

  /* ---------- Home ---------- */
  function renderHome() {
    var rows = $('rows'), keepFocus = S.moving || (document.activeElement && document.activeElement._key);
    rows.innerHTML = '';
    function row(title, items) {
      if (!items.length) return;
      var r = el('div', 'row'); r.appendChild(el('h2', '', title));
      var h = el('div', 'hscroll'); items.forEach(function (it) { var c = card(it); c._key = it._key || (title + '|' + (it.name || it.label)); if (S.moving && c._key === S.moving) c.classList.add('moving'); h.appendChild(c); });
      r.appendChild(h); rows.appendChild(r);
    }
    var resume = S.history.filter(function (h) { return h.pos > 15 && !nearEnd(h.pos, h.dur) && h.kind !== 'image'; }).slice(0, 12)
      .map(function (h) { var c = copy(h); c.name = h.title; c.progress = h.dur ? h.pos / h.dur : 0; c.sub = 'Ripreso da ' + fmt(h.pos); c.homeResume = true; return c; });
    row('Continua a guardare', resume);
    row('Preferiti', S.favs.map(function (f, i) { var c = copy(f); c.favIndex = i; c._key = 'fav|' + favKey(f); return c; }));
    var browse = [];
    S.servers.forEach(function (sv) { browse.push(serverItem(sv)); });
    browse.push({ name: 'Rete locale', icon: 'lan', sub: 'DLNA, Jellyfin, Emby, Plex', node: { src: 'netroot', title: 'Rete locale' } });
    browse.push({ name: 'Flusso di rete', icon: 'globe', sub: 'URL, HLS, DASH, M3U', action: openStream });
    browse.push({ name: 'Aggiungi server', icon: 'add', sub: 'Jellyfin, Emby, Plex, WebDAV', action: addServerMenu });
    var LOCAL = { webos: ['Archivio USB', 'Chiavette e dischi', 'usb'], desktop: ['Questo PC', 'Dischi e cartelle', 'folder'], android: ['Memoria e USB', 'Telefono, scheda SD, USB', 'usb'] }[PLATFORM];
    browse.push({ name: LOCAL[0], icon: LOCAL[2], sub: LOCAL[1], node: { src: 'usbroot', title: LOCAL[0] } });
    row('Sfoglia', browse);
    row('Playlist', [
      { name: 'Coda di riproduzione', icon: 'queue', badge: S.queue.length ? String(S.queue.length) : '', sub: S.queue.length ? S.queue.length + ' elementi' : 'Vuota', node: { src: 'queue', title: 'Coda di riproduzione' } },
      { name: 'Cronologia', icon: 'history', sub: S.history.length + ' elementi', node: { src: 'history', title: 'Cronologia' } }
    ]);
    row('Altro', [
      { name: 'Impostazioni', icon: 'gear', action: settingsMenu },
    ].concat(TOUCH ? [] : [{ name: PLATFORM === 'desktop' ? 'Tastiera' : 'Telecomando', icon: 'help', action: helpPanel }]).concat([
      { name: 'Informazioni', icon: 'info', action: aboutPanel }
    ]));
    var all = rows.querySelectorAll('.card'), target = all[0];
    for (var i = 0; i < all.length; i++) if (all[i]._key === keepFocus) target = all[i];
    if (S.screen === 'home' && $('panel').classList.contains('hidden') && target) { target.focus(); ensureVisible(target); }
  }

  /* ---------- Browser ---------- */
  function openNode(node, replace) {
    if (!node) return;
    if (replace) S.stack.pop();
    S.stack.push({ node: node, focus: 0 });
    loadCurrent();
  }
  function loadCurrent() {
    var top = S.stack[S.stack.length - 1]; if (!top) return goHome();
    show('browser'); renderCrumb();
    var grid = $('grid'); grid.innerHTML = ''; grid.scrollTop = 0; clearPreview();
    var loader = SRC[top.node.src]; if (!loader) return;
    spin(true);
    var stamp = top.stamp = Date.now();
    loader(top.node, function (err, items) {
      spin(false);
      if (top.stamp !== stamp || S.stack[S.stack.length - 1] !== top) return;
      top.items = items || [];
      if (err) { var e = el('div', 'empty'); e.textContent = err; grid.appendChild(e); var b = card({ name: 'Riprova', icon: 'refresh', action: loadCurrent }); grid.appendChild(b); b.focus(); return; }
      if (!items.length) { grid.appendChild(el('div', 'empty', 'Questa cartella è vuota.')); var bk = card({ name: 'Indietro', icon: 'back', action: goBack }); grid.appendChild(bk); bk.focus(); return; }
      items.forEach(function (it) { grid.appendChild(card(it)); });
      var cards = grid.querySelectorAll('.card'), f = cards[Math.min(top.focus || 0, cards.length - 1)];
      if (f && $('panel').classList.contains('hidden')) { f.focus(); ensureVisible(f); onFocusCard(f); }
    });
  }
  function renderCrumb() {
    var c = $('crumb'); c.innerHTML = '';
    var names = S.stack.map(function (s) { return s.node.title; });
    if (names.length > 3) names = ['…'].concat(names.slice(-3));
    names.forEach(function (n, i) { if (i) c.appendChild(document.createTextNode('  ›  ')); var b = el(i === names.length - 1 ? 'b' : 'span', '', n); c.appendChild(b); });
  }
  function goBack() {
    if (S.stack.length > 1) { S.stack.pop(); loadCurrent(); } else goHome();
  }
  function goHome() { S.stack = []; show('home'); renderHome(); }

  /* ---------- Anteprima ---------- */
  var pvTimer = 0;
  function clearPreview() { stopPreview(); $('pvImg').style.display = 'none'; $('pvIcon').innerHTML = ''; $('pvTitle').textContent = ''; $('pvInfo').innerHTML = ''; }
  function stopPreview() {
    clearTimeout(pvTimer); $('pvTag').classList.remove('on');
    // l'elemento video dell'anteprima viene eliminato del tutto: sulle TV LG un secondo
    // lettore nella pagina può contendere il canale audio a quello principale
    if (pv) { try { pv.pause(); } catch (e) {} pv.removeAttribute('src'); try { pv.load(); } catch (e) {} if (pv.parentNode) pv.parentNode.removeChild(pv); pv = null; }
  }
  function onFocusCard(c) {
    if (S.screen !== 'browser' || !c || !c._it) return;
    var it = c._it, top = S.stack[S.stack.length - 1];
    if (top) top.focus = Array.prototype.indexOf.call($('grid').querySelectorAll('.card'), c);
    stopPreview();
    var img = $('pvImg'), icon = it.icon || (it.dir ? 'folder' : it.kind === 'audio' ? 'music' : it.kind === 'image' ? 'image' : it.kind === 'sub' ? 'subs' : 'movie');
    $('pvIcon').innerHTML = svgIcon(icon);
    if (it.thumb) { img.style.display = 'block'; img.onerror = function () { img.style.display = 'none'; }; img.src = it.thumb; } else img.style.display = 'none';
    $('pvTitle').textContent = it.name || '';
    var info = [];
    function add(k, val) { if (val) info.push('<div>' + k + ': <span>' + String(val).replace(/</g, '&lt;') + '</span></div>'); }
    if (it.dir) { add('Tipo', it.sub || 'Cartella'); }
    else {
      add('Tipo', { video: 'Video', audio: 'Audio', image: 'Immagine', sub: 'Sottotitoli', list: 'Playlist' }[it.kind] + (it.ext ? ' · ' + it.ext.toUpperCase() : it.container ? ' · ' + String(it.container).toUpperCase() : ''));
      add('Durata', it.duration ? fmt(it.duration) : ''); add('Dimensione', sz(it.size)); add('Risoluzione', it.resolution);
      add('Artista', it.artist); add('Album', it.album); add('Anno', it.year || (it.date ? String(it.date).slice(0, 4) : ''));
      var h = histFor(it.url); if (h && h.pos > 15) add('Interrotto a', fmt(h.pos));
      if (it.subs && it.subs.length) add('Sottotitoli', it.subs.length + ' disponibili');
      if (it.overview) info.push('<div style="margin-top:10px;max-height:190px;overflow:hidden">' + String(it.overview).replace(/</g, '&lt;') + '</div>');
    }
    $('pvInfo').innerHTML = info.join('');
    // anteprima animata del video dopo una breve pausa sulla scheda
    if (!it.dir && it.kind === 'video' && it.url && S.settings.preview) {
      pvTimer = setTimeout(function () {
        if (S.screen !== 'browser') return;
        pv = document.createElement('video'); pv.muted = true; pv.setAttribute('muted', ''); pv.setAttribute('playsinline', '');
        pv.id = 'pvVideo'; pv.tabIndex = -1; $('pvTag').parentNode.insertBefore(pv, $('pvTag'));
        pv.onloadedmetadata = function () { var d = pv.duration; if (isFinite(d) && d > 30) { try { pv.currentTime = Math.min(d * 0.1, 300); } catch (e) {} } };
        pv.onplaying = function () { $('pvTag').classList.add('on'); };
        pv.onerror = function () { stopPreview(); };
        pv.src = it.url; try { var p = pv.play(); if (p && p.catch) p.catch(function () {}); } catch (e) {}
      }, 1300);
    }
  }

  /* ---------- Azione su una scheda ---------- */
  function activate(c) {
    var it = c._it; if (!it) return;
    if (it.action) return it.action();
    if (it.found) return openFound(it.found);
    if (it.node) return openNode(it.node);
    if (it.kind === 'sub') { if (v.getAttribute('src')) { loadSubUrl(it.local ? null : it.url, it.local, it.name); osd('Sottotitoli aggiunti al video in riproduzione'); } else osd('Avvia prima un video, poi scegli i sottotitoli'); return; }
    if (it.homeResume) return playList([it], 0);
    if (typeof it.qIndex === 'number') return playIndex(it.qIndex);
    // riproduce l'elemento e mette in coda il resto della cartella (stesso tipo)
    var top = S.stack[S.stack.length - 1], list = (top && top.items) || [it];
    var media = list.filter(function (x) { return !x.dir && x.url && (x.kind === it.kind); });
    var idx = media.indexOf(it); if (idx < 0) { media = [it]; idx = 0; }
    playList(media, idx);
  }
  function itemOptions(c) {
    var it = c && c._it; if (!it) return;
    var items = [];
    if (it.server) items.push({ label: 'Rimuovi questo server', icon: 'trash', fn: function () { S.servers = S.servers.filter(function (s) { return s.id !== it.server.id; }); saveServers(); osd('Server rimosso'); S.screen === 'home' ? renderHome() : loadCurrent(); } });
    if (!it.dir && it.url) {
      items.push({ label: 'Riproduci', icon: 'play', fn: function () { activate(c); } });
      items.push({ label: 'Riproduci dall\'inizio', icon: 'prev', fn: function () { var h = histFor(it.url); if (h) h.pos = 0; it.serverResume = 0; activate(c); } });
      items.push({ label: 'Aggiungi alla coda', icon: 'queue', fn: function () { S.queue.push(cleanItem(it)); osd('Aggiunto alla coda'); } });
      if (S.stack.length && S.stack[S.stack.length - 1].node.src === 'history') items.push({ label: 'Togli dalla cronologia', icon: 'trash', fn: function () { S.history = S.history.filter(function (h) { return h.url !== it.url; }); save('history', S.history); loadCurrent(); } });
    }
    if (it.homeResume) items.push({ label: 'Togli da "Continua a guardare"', icon: 'trash', fn: function () { var h = histFor(it.url); if (h) { h.pos = 0; save('history', S.history); } renderHome(); } });
    if (typeof it.favIndex === 'number') items.push({ label: 'Sposta (frecce ◀ ▶, poi OK)', icon: 'tune', fn: function () { startMove(c); } });
    if ((it.url && !it.dir) || (it.dir && it.node && it.node.src !== 'favs' && it.node.src !== 'queue' && it.node.src !== 'history'))
      items.push({ label: isFavItem(it) ? 'Togli dai preferiti' : 'Aggiungi ai preferiti', icon: 'star', fn: function () { toggleFav(it); } });
    if (it.dir && it.node && top()) items.push({ label: 'Riproduci tutta la cartella', icon: 'play', fn: function () { playFolder(it.node); } });
    if (!items.length) return;
    panel(it.name || 'Opzioni', { items: items });
  }
  // Spostamento delle schede preferite nella home
  function startMove(c) { S.moving = c._key; renderHome(); osd('Usa ◀ ▶ per spostare, OK per confermare', 4000); }
  function moveFav(dir) {
    var i = -1; S.favs.forEach(function (f, n) { if ('fav|' + favKey(f) === S.moving) i = n; });
    var j = i + dir; if (i < 0 || j < 0 || j >= S.favs.length) return;
    var t = S.favs[i]; S.favs[i] = S.favs[j]; S.favs[j] = t; save('favs', S.favs); renderHome();
  }
  function endMove() { S.moving = null; renderHome(); osd('Posizione salvata'); }
  function top() { return S.stack[S.stack.length - 1]; }
  function playFolder(node) {
    var loader = SRC[node.src]; spin(true);
    loader(node, function (err, items) {
      spin(false); if (err) return osd(err);
      var media = (items || []).filter(function (x) { return !x.dir && x.url && (x.kind === 'video' || x.kind === 'audio'); });
      if (!media.length) return osd('Nessun video o brano in questa cartella');
      playList(media, 0);
    });
  }
  function cleanItem(it) { return { name: it.name, url: it.url, kind: it.kind, thumb: it.thumb, local: it.local, subs: it.subs, duration: it.duration, size: it.size, artist: it.artist, album: it.album, ext: it.ext }; }
  function openStream() {
    var recent = load('recent', []);
    form('Flusso di rete', [{ id: 'url', label: 'Indirizzo del video, dell\'audio o della playlist (HTTP, HTTPS, HLS .m3u8, DASH .mpd, .m3u, .pls)', value: 'http://' }], function (f) {
      var u = f.url.trim(); if (!u || u === 'http://') return;
      recent = recent.filter(function (x) { return x !== u; }); recent.unshift(u); save('recent', recent.slice(0, 10));
      if (/\.(m3u|pls)(\?|$)/i.test(u)) openNode({ src: 'm3uurl', url: u, title: nameOf(u) });
      else playList([{ name: nameOf(u), url: u, kind: /\.(mp3|aac|flac|ogg|m4a|opus)(\?|$)/i.test(u) ? 'audio' : 'video' }], 0);
    }, recent.map(function (u) { return { label: u, icon: 'history', fn: function () { if (/\.(m3u|pls)(\?|$)/i.test(u)) openNode({ src: 'm3uurl', url: u, title: nameOf(u) }); else playList([{ name: nameOf(u), url: u, kind: 'video' }], 0); } }; }));
  }

  /* ================= Lettore ================= */
  function nearEnd(pos, dur) { return dur > 0 && pos > dur - Math.max(10, Math.min(60, dur * 0.03)); }
  function histFor(u) { for (var i = 0; i < S.history.length; i++) if (S.history[i].url === u) return S.history[i]; return null; }
  function playList(list, idx) { S.queue = list.map(cleanItemKeep); S.qi = -1; playIndex(idx); }
  function cleanItemKeep(it) { var c = cleanItem(it); c.serverResume = it.serverResume; c.overview = it.overview; return c; }
  var BTN = {};
  function buildButtons() {
    var row = $('btnrow'); row.innerHTML = '';
    [['audio', 'audio', 'Tracce audio', audioMenu], ['subs', 'subs', 'Sottotitoli', subMenu],
     ['prev', 'prev', 'Precedente', function () { prev(); }, 'sep'], ['rew', 'rew', 'Indietro 10 s', function () { seekBy(-10); }],
     ['pp', 'play', 'Play/Pausa', togglePlay, 'big'], ['ff', 'ff', 'Avanti 10 s', function () { seekBy(10); }], ['next', 'next', 'Successivo', function () { next(); }],
     ['queue', 'queue', 'Coda', queuePanel, 'sep'], ['loop', 'repeat', 'Ripeti', toggleLoop], ['opts', 'tune', 'Opzioni', optionsMenu]
    ].forEach(function (b) {
      var e = el('button', 'pb f ' + (b[4] || '')); e.innerHTML = svgIcon(b[1]); e._fn = b[3]; e.title = b[2]; row.appendChild(e); BTN[b[0]] = e;
    });
    updModes();
  }
  function androidPlay(i) {
    var items = S.queue.map(function (x) {
      var h = histFor(x.url), r = S.settings.resume ? ((h && h.pos) || x.serverResume || 0) : 0;
      if (h && nearEnd(r, h.dur)) r = 0;
      return { url: x.url, title: x.name, kind: x.kind, thumb: x.thumb || '', resume: r > 15 ? r : 0, subs: (x.subs || []).map(function (s) { return s.url; }) };
    });
    S.qi = i; recordHistory(S.queue[i], items[i].resume);
    androidCall('play', { items: items, index: i, loop: S.loop, shuffle: S.shuffle }, function (r) {
      // il lettore restituisce, per ogni elemento visto, la posizione raggiunta
      (r && r.positions || []).forEach(function (p) {
        var it = null; S.queue.forEach(function (q) { if (q.url === p.url) it = q; });
        if (!it) return;
        recordHistory(it, 0);
        var h = histFor(p.url); if (!h) return;
        h.pos = p.ended ? 0 : (p.pos || 0); if (p.dur) h.dur = p.dur;
      });
      save('history', S.history);
      if (S.screen === 'home') renderHome();
    });
  }
  function playIndex(i) {
    if (i < 0 || i >= S.queue.length) return;
    if (PLATFORM === 'android' && S.queue[i].kind !== 'image') return androidPlay(i);
    stopPreview();
    var it = S.queue[i]; S.qi = i; S.subDelay = 0;
    show('player'); showUi(true);
    $('pTitle').textContent = it.name; $('pSub').textContent = S.queue.length > 1 ? (i + 1) + ' di ' + S.queue.length : '';
    clearSubs();
    if (it.kind === 'image') return showImage(it);
    $('photo').classList.add('hidden'); v.style.display = 'block';
    var art = $('audioArt');
    if (it.kind === 'audio') { art.classList.remove('hidden'); $('artImg').src = it.thumb || 'img/logo.png'; $('artTitle').textContent = it.name; $('artSub').textContent = [it.artist, it.album].filter(Boolean).join(' · '); }
    else art.classList.add('hidden');
    var h = histFor(it.url), resumeAt = S.settings.resume ? ((h && h.pos) || it.serverResume || 0) : 0;
    if (h && nearEnd(resumeAt, h.dur)) resumeAt = 0;
    S.posReady = !(resumeAt > 15); S.lastPos = resumeAt > 15 ? resumeAt : 0; S.resumeAt = resumeAt;
    v.src = it.url;
    var p = v.play(); if (p && p.catch) p.catch(function () {});
    (it.subs || []).forEach(function (s, n) { loadSubUrl(s.url, null, s.label, n === 0 && false); });
    if (it.local && it.kind === 'video') autoSubs(it.local);
    recordHistory(it, resumeAt);
    focusPlayer();
  }
  function recordHistory(it, pos) {
    if (it.kind === 'image') return;
    var h = histFor(it.url);
    if (!h) { h = { url: it.url, title: it.name, thumb: it.thumb, kind: it.kind, subs: it.subs, local: it.local, pos: pos || 0, dur: it.duration || 0 }; S.history.unshift(h); }
    else { S.history.splice(S.history.indexOf(h), 1); S.history.unshift(h); }
    h.ts = Date.now(); S.history = S.history.slice(0, 40); save('history', S.history);
  }
  // Ripresa: il salto al punto salvato si fa quando la TV è pronta (canplay), e si riprova se non riesce
  function applyResume() {
    if (S.posReady || !v.getAttribute('src')) return;
    var t = S.resumeAt;
    try { v.currentTime = t; } catch (e) { return; }
    setTimeout(function () {
      if (S.posReady) return;
      if (Math.abs(v.currentTime - t) < 5) { S.posReady = true; osd('Ripreso da ' + fmt(t) + ' — premi ⏮ per ricominciare', 3500); }
      else applyResume();
    }, 700);
  }
  v.addEventListener('loadedmetadata', applyResume);
  v.addEventListener('canplay', applyResume);
  v.addEventListener('playing', applyResume);
  // Salvataggio: solo posizioni valide, mai lo "0:00" che la TV segnala mentre carica o si chiude
  var lastSave = 0;
  function savePos(force) {
    var it = S.queue[S.qi]; if (!it || it.kind === 'image') return;
    var h = histFor(it.url); if (!h) return;
    if (S.lastPos > 0) h.pos = S.lastPos;
    if (isFinite(v.duration) && v.duration > 0) h.dur = v.duration;
    h.ts = Date.now(); save('history', S.history); lastSave = Date.now();
  }
  v.addEventListener('timeupdate', function () {
    updTime();
    if (!S.posReady || v.seeking || v.readyState < 2 || !v.getAttribute('src')) return;
    if (v.currentTime > 1) S.lastPos = v.currentTime;
    if (Date.now() - lastSave > 4000) savePos();
  });
  v.addEventListener('seeked', function () { if (S.posReady && v.currentTime > 1) { S.lastPos = v.currentTime; savePos(); } });
  v.addEventListener('pause', function () { if (S.posReady) savePos(); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) savePos(); });
  window.addEventListener('pagehide', function () { savePos(); });
  window.addEventListener('beforeunload', function () { savePos(); });
  function showImage(it) {
    try { v.pause(); } catch (e) {} v.removeAttribute('src'); v.load(); v.style.display = 'none'; $('audioArt').classList.add('hidden');
    var ph = $('photo'); ph.classList.remove('hidden'); ph.src = it.url; focusPlayer();
  }
  function stopPlayer() {
    var it = S.queue[S.qi];
    if (it && S.posReady && v.currentTime > 1) S.lastPos = v.currentTime;
    savePos(); S.posReady = false;
    try { v.pause(); } catch (e) {} v.removeAttribute('src'); try { v.load(); } catch (e) {}
    $('photo').classList.add('hidden'); clearTimeout(S.sleepT);
  }
  function exitPlayer() { stopPlayer(); if (S.stack.length) { show('browser'); loadCurrent(); } else goHome(); }
  function togglePlay() {
    var it = S.queue[S.qi]; if (it && it.kind === 'image') return next();
    if (v.paused) { var p = v.play(); if (p && p.catch) p.catch(function () {}); } else v.pause();
    showUi();
  }
  function nextIdx(dir) {
    var n = S.queue.length; if (!n) return -1;
    if (S.shuffle && n > 1) { var r; do { r = Math.floor(Math.random() * n); } while (r === S.qi); return r; }
    var j = S.qi + dir;
    if (j >= n) return S.loop === 1 ? 0 : -1;
    if (j < 0) return S.loop === 1 ? n - 1 : 0;
    return j;
  }
  function next() { var j = nextIdx(1); if (j >= 0) playIndex(j); else osd('Fine della coda'); }
  function prev() { if (v.currentTime > 5) { S.lastPos = 0; v.currentTime = 0; var h0 = S.queue[S.qi] && histFor(S.queue[S.qi].url); if (h0) { h0.pos = 0; save('history', S.history); } return; } var j = nextIdx(-1); if (j >= 0) playIndex(j); }
  function seekBy(s) {
    if (!v.getAttribute('src')) return;
    if (!isFinite(v.duration) && !(v.seekable && v.seekable.length)) return osd('Flusso in diretta: non si può spostare');
    v.currentTime = Math.max(0, Math.min((isFinite(v.duration) ? v.duration - 1 : 1e9), v.currentTime + s));
    osd((s > 0 ? '+' : '') + s + ' s  →  ' + fmt(v.currentTime), 1200); showUi();
  }
  function toggleLoop() { S.loop = (S.loop + 1) % 3; save('loop', S.loop); updModes(); osd(['Ripeti: disattivato', 'Ripeti: tutta la coda', 'Ripeti: questo elemento'][S.loop]); }
  function updModes() { if (BTN.loop) { BTN.loop.classList.toggle('on', S.loop > 0); BTN.loop.innerHTML = svgIcon('repeat') + (S.loop === 2 ? '<small style="font-size:20px">1</small>' : ''); } }
  v.addEventListener('play', function () { if (BTN.pp) BTN.pp.innerHTML = svgIcon('pause'); showUi(); });
  v.addEventListener('pause', function () { if (BTN.pp) BTN.pp.innerHTML = svgIcon('play'); showUi(true); });
  v.addEventListener('durationchange', updTime);
  v.addEventListener('progress', updTime);
  v.addEventListener('ended', function () {
    var it = S.queue[S.qi]; if (it) { var h = histFor(it.url); if (h) { h.pos = 0; S.lastPos = 0; save('history', S.history); } }
    if (S.loop === 2) { v.currentTime = 0; v.play(); return; }
    var j = nextIdx(1); if (j >= 0) playIndex(j); else exitPlayer();
  });
  v.addEventListener('error', function () {
    if (!v.getAttribute('src')) return;
    var c = v.error ? v.error.code : 0;
    osd(['', 'Riproduzione interrotta', 'Errore di rete: il file non è raggiungibile', 'Errore di decodifica: codec non supportato dalla TV', 'Formato non supportato dalla TV'][c] || 'Errore di riproduzione', 5000);
  });
  var stalled = false, lastFix = 0;
  function fixAudio(manual) {
    if (!v.getAttribute('src') || !isFinite(v.currentTime)) return;
    if (!manual && Date.now() - lastFix < 3000) return;
    lastFix = Date.now();
    var t = v.currentTime; try { v.currentTime = Math.max(0, t - 0.5); } catch (e) {}
    if (manual) osd('Audio riallineato');
  }
  v.addEventListener('waiting', function () { spin(true); if (S.posReady) stalled = true; });
  v.addEventListener('playing', function () {
    spinN = 0; spin(false);
    // dopo un'interruzione del caricamento alcune TV LG riprendono il video senza audio:
    // un piccolo salto sul punto attuale lo ripristina (come andare avanti e indietro a mano)
    if (stalled && Date.now() - lastFix > 8000) { stalled = false; setTimeout(function () { fixAudio(false); }, 300); }
    stalled = false;
  });
  v.addEventListener('canplay', function () { spinN = 0; spin(false); });

  // Sorveglianza dell'audio. Alcune TV LG (soprattutto webOS 3) dopo un blocco del caricamento
  // riprendono il video senza audio e senza segnalare l'evento 'waiting'. Se il tempo resta fermo
  // per più di 1,5 s e poi riparte, rifaccio il piccolo salto che ripristina l'audio. Se la TV
  // fornisce il contatore dei byte audio decodificati, uso anche quello per accorgermi dell'audio fermo.
  var wd = { t: -1, frozen: 0, ab: -1, abT: 0, abInc: 0 };
  setInterval(function () {
    if (S.screen !== 'player' || !v.getAttribute('src') || v.paused || v.seeking || v.ended || !S.posReady) { wd.t = -1; wd.frozen = 0; wd.abT = 0; return; }
    var now = Date.now(), t = v.currentTime;
    if (wd.t >= 0 && t === wd.t) { if (!wd.frozen) wd.frozen = now; wd.t = t; return; }
    if (wd.frozen && now - wd.frozen > 1500 && now - lastFix > 8000) { wd.abInc = 0; setTimeout(function () { fixAudio(false); }, 300); }
    wd.frozen = 0; wd.t = t;
    var ab = v.webkitAudioDecodedByteCount;
    if (typeof ab !== 'number' || ab <= 0 || v.muted || v.volume === 0) { wd.abT = 0; return; }
    if (ab !== wd.ab) { if (wd.ab >= 0 && ab > wd.ab) wd.abInc++; wd.ab = ab; wd.abT = 0; return; }
    // il contatore deve essere già stato visto crescere più volte, altrimenti la TV non lo aggiorna
    if (wd.abInc < 4) return;
    if (!wd.abT) wd.abT = now;
    else if (now - wd.abT > 3000 && now - lastFix > 8000) { wd.abT = 0; wd.abInc = 0; fixAudio(false); }
  }, 500);

  function updTime() {
    var d = v.duration, c = v.currentTime || 0, p = isFinite(d) && d ? c / d * 100 : 0;
    $('cur').textContent = fmt(c); $('dur').textContent = isFinite(d) ? fmt(d) : 'LIVE';
    $('prog').style.width = p + '%'; $('knob').style.left = p + '%';
    try { if (v.buffered.length && isFinite(d)) $('buf').style.width = (v.buffered.end(v.buffered.length - 1) / d * 100) + '%'; } catch (e) {}
  }
  var uiT;
  function showUi(sticky) {
    var pl = $('player'); pl.classList.remove('idle'); clearTimeout(uiT);
    if (!sticky) uiT = setTimeout(function () { if (!v.paused && $('panel').classList.contains('hidden')) pl.classList.add('idle'); }, 4500);
  }
  function uiHidden() { return $('player').classList.contains('idle'); }
  function focusPlayer() { var sk = $('seek'); if (sk && $('player').contains(sk)) sk.focus(); else if (BTN.pp) BTN.pp.focus(); }

  /* ---------- Sottotitoli ---------- */
  function clearSubs() { Array.prototype.slice.call(v.querySelectorAll('track')).forEach(function (t) { v.removeChild(t); }); }
  function srt2vtt(s) {
    s = s.replace(/^\uFEFF/, '').replace(/\r/g, '');
    if (/^WEBVTT/.test(s)) return s;
    if (/\[Script Info\]/i.test(s)) return ass2vtt(s);
    return 'WEBVTT\n\n' + s.replace(/(\d\d:\d\d:\d\d),(\d\d\d)/g, '$1.$2').replace(/\{\\[^}]*\}/g, '');
  }
  function ass2vtt(s) {
    var out = ['WEBVTT', ''], fmtCols = null;
    function t(x) { var p = x.split(':'); var sec = parseFloat(p[2]); return ('0' + p[0]).slice(-2) + ':' + p[1] + ':' + (sec < 10 ? '0' : '') + sec.toFixed(3); }
    s.split('\n').forEach(function (l) {
      if (/^Format:/i.test(l) && !fmtCols) fmtCols = l.slice(7).split(',').map(function (x) { return x.trim().toLowerCase(); });
      if (/^Dialogue:/i.test(l) && fmtCols) {
        var parts = l.slice(9).split(','), n = fmtCols.length, txt = parts.slice(n - 1).join(',');
        var st = parts[fmtCols.indexOf('start')].trim(), en = parts[fmtCols.indexOf('end')].trim();
        out.push(t(st) + ' --> ' + t(en)); out.push(txt.replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n')); out.push('');
      }
    });
    return out.join('\n');
  }
  function addSubText(txt, label) {
    var blob = URL.createObjectURL(new Blob([srt2vtt(txt)], { type: 'text/vtt' }));
    var tr = document.createElement('track'); tr.kind = 'subtitles'; tr.label = label || 'Sottotitoli'; tr.src = blob;
    v.appendChild(tr);
    var n = v.textTracks.length - 1;
    setTimeout(function () { selectSub(n); }, 300);
  }
  function loadSubUrl(u, localPath, label) {
    if (localPath) return luna('readText', { path: localPath }, function (r) { if (r.returnValue) addSubText(r.text, label); });
    api('GET', u, {}, null, function (err, j, text) { if (!err && text) addSubText(text, label); });
  }
  function autoSubs(local) {
    var dir = local.replace(/[\\\/][^\\\/]+$/, ''), base = local.replace(/^.*[\\\/]/, '').replace(/\.[^.]+$/, '').toLowerCase();
    luna('list', { path: dir }, function (r) {
      if (!r.returnValue) return;
      r.items.forEach(function (x) {
        if (!x.dir && RX_SUB.test(extOf(x.name)) && x.name.toLowerCase().indexOf(base) === 0)
          loadSubUrl(null, x.path, x.name.slice(base.length).replace(/^[._-]/, '') || 'Esterni');
      });
    });
  }
  function selectSub(n) { for (var i = 0; i < v.textTracks.length; i++) v.textTracks[i].mode = i === n ? 'showing' : 'disabled'; }
  function shiftSubs(delta) {
    S.subDelay += delta;
    for (var i = 0; i < v.textTracks.length; i++) {
      var tr = v.textTracks[i]; if (tr.mode !== 'showing' || !tr.cues) continue;
      for (var j = 0; j < tr.cues.length; j++) { tr.cues[j].startTime += delta; tr.cues[j].endTime += delta; }
    }
    osd('Ritardo sottotitoli: ' + (S.subDelay > 0 ? '+' : '') + S.subDelay.toFixed(1) + ' s');
  }

  /* ---------- Menu del lettore ---------- */
  function audioMenu() {
    var at = v.audioTracks, items = [];
    if (at && at.length) for (var i = 0; i < at.length; i++) (function (i) {
      items.push({ label: 'Traccia ' + (i + 1) + (at[i].language ? ' – ' + at[i].language.toUpperCase() : '') + (at[i].label ? ' (' + at[i].label + ')' : ''), sel: at[i].enabled, icon: 'audio',
        fn: function () { for (var j = 0; j < at.length; j++) at[j].enabled = j === i; osd('Audio: traccia ' + (i + 1)); } });
    })(i);
    else items.push({ label: 'Una sola traccia audio disponibile', icon: 'audio', fn: function () {} });
    items.push({ label: 'Ripristina l\'audio (se è sparito)', icon: 'refresh', fn: function () { fixAudio(true); } });
    items.push({ label: v.muted ? 'Riattiva audio' : 'Disattiva audio', icon: 'audio', fn: function () { v.muted = !v.muted; } });
    panel('Tracce audio', { items: items });
  }
  function subMenu() {
    var items = [{ label: 'Disattiva sottotitoli', icon: 'subs', fn: function () { selectSub(-1); osd('Sottotitoli disattivati'); } }];
    for (var i = 0; i < v.textTracks.length; i++) (function (i) {
      var t = v.textTracks[i];
      items.push({ label: t.label || t.language || ('Traccia ' + (i + 1)), sel: t.mode === 'showing', icon: 'subs', fn: function () { selectSub(i); } });
    })(i);
    items.push({ label: 'Ritardo +0,5 s', icon: 'ff', keep: true, fn: function () { shiftSubs(0.5); } });
    items.push({ label: 'Ritardo −0,5 s', icon: 'rew', keep: true, fn: function () { shiftSubs(-0.5); } });
    items.push({ label: 'Carica sottotitoli da un indirizzo…', icon: 'globe', fn: function () { form('Sottotitoli', [{ id: 'url', label: 'Indirizzo del file .srt, .vtt o .ass', value: 'http://' }], function (f) { loadSubUrl(f.url, null, nameOf(f.url)); }); } });
    panel('Sottotitoli', { items: items });
  }
  function optionsMenu() {
    var rates = [0.5, 0.75, 1, 1.25, 1.5, 2];
    panel('Opzioni di riproduzione', { items: [
      { label: 'Velocità: ' + v.playbackRate + 'x', icon: 'ff', fn: function () { panel('Velocità', { items: rates.map(function (r) { return { label: r + 'x' + (r === 1 ? ' (normale)' : ''), sel: v.playbackRate === r, fn: function () { v.playbackRate = r; osd('Velocità ' + r + 'x'); } }; }) }); } },
      { label: 'Formato immagine', icon: 'image', fn: function () {
        var m = [['Adatta allo schermo', ''], ['Riempi (stira)', 'fill'], ['Ritaglia / zoom', 'cover']];
        panel('Formato immagine', { items: m.map(function (x, i) { return { label: x[0], sel: S.aspect === i, fn: function () { S.aspect = i; v.className = x[1]; osd(x[0]); } }; }) });
      } },
      { label: 'Vai a un punto preciso…', icon: 'history', fn: function () { form('Vai a', [{ id: 't', label: 'Tempo (es. 1:23:45 oppure 90)', value: '' }], function (f) { var t = f.t.split(':').reduce(function (a, b) { return a * 60 + (+b || 0); }, 0); if (t >= 0) v.currentTime = t; }); } },
      { label: 'Casuale: ' + (S.shuffle ? 'sì' : 'no'), icon: 'shuffle', fn: function () { S.shuffle = !S.shuffle; save('shuf', S.shuffle); osd('Casuale: ' + (S.shuffle ? 'sì' : 'no')); } },
      { label: 'Timer di spegnimento', icon: 'history', fn: function () {
        panel('Timer di spegnimento', { items: [0, 15, 30, 60, 90].map(function (m) { return { label: m ? m + ' minuti' : 'Disattivato', fn: function () {
          clearTimeout(S.sleepT); if (m) { S.sleepT = setTimeout(function () { v.pause(); osd('Timer scaduto: riproduzione in pausa', 6000); }, m * 60000); osd('La riproduzione si fermerà tra ' + m + ' minuti'); } else osd('Timer disattivato');
        } }; }) });
      } },
      { label: 'Informazioni sul file', icon: 'info', fn: mediaInfo }
    ] });
  }
  function mediaInfo() {
    var it = S.queue[S.qi] || {}, at = v.audioTracks;
    var rows = [['Nome', it.name], ['Risoluzione', v.videoWidth ? v.videoWidth + ' × ' + v.videoHeight : '–'], ['Durata', fmt(v.duration)],
      ['Tracce audio', at ? at.length : '–'], ['Sottotitoli', v.textTracks.length], ['Origine', (it.url || '').replace(/(api_key|X-Plex-Token)=[^&]+/g, '$1=…').slice(0, 90)]];
    panel('Informazioni sul file', { html: '<table>' + rows.map(function (r) { return '<tr><td><b>' + r[0] + '</b></td><td>' + String(r[1]).replace(/</g, '&lt;') + '</td></tr>'; }).join('') + '</table>', items: [{ label: 'Chiudi', fn: function () {} }] });
  }
  function queuePanel() {
    panel('Coda di riproduzione', { items: S.queue.map(function (x, i) { return { label: (i + 1) + '. ' + x.name, sel: i === S.qi, icon: x.kind === 'audio' ? 'music' : 'movie', fn: function () { playIndex(i); } }; }) });
  }

  /* ---------- Impostazioni, aiuto, informazioni ---------- */
  function settingsMenu() {
    panel('Impostazioni', { items: [
      { label: 'Anteprima video automatica: ' + (S.settings.preview ? 'sì' : 'no'), icon: 'movie', fn: function () { S.settings.preview = !S.settings.preview; save('settings', S.settings); settingsMenu(); } },
      { label: 'Riprendi dal punto interrotto: ' + (S.settings.resume ? 'sì' : 'no'), icon: 'history', fn: function () { S.settings.resume = !S.settings.resume; save('settings', S.settings); settingsMenu(); } },
      { label: 'Gestisci server (' + S.servers.length + ')', icon: 'server', fn: function () {
        if (!S.servers.length) return panel('Server', { html: '<p>Nessun server salvato.</p>', items: [{ label: 'Aggiungi server', icon: 'add', fn: addServerMenu }] });
        panel('Rimuovi un server', { items: S.servers.map(function (sv) { return { label: sv.name + ' (' + TYPE_NAMES[sv.type] + ')', icon: 'trash', fn: function () { S.servers = S.servers.filter(function (s) { return s !== sv; }); saveServers(); osd('Server rimosso'); renderHome(); } }; }) });
      } },
      { label: 'Mostra i codici dei tasti premuti: ' + (keyDiag ? 'sì' : 'no'), icon: 'help', fn: function () { keyDiag = !keyDiag; osd(keyDiag ? 'Ora ogni tasto mostra il suo codice in alto a destra' : 'Codici dei tasti nascosti'); } },
      { label: 'Cancella cronologia', icon: 'trash', fn: function () { S.history = []; save('history', []); osd('Cronologia cancellata'); renderHome(); } },
      { label: 'Svuota preferiti', icon: 'trash', fn: function () { S.favs = []; save('favs', []); osd('Preferiti svuotati'); renderHome(); } }
    ] });
  }
  function helpPanel() {
    panel('Telecomando', { html: '<table>' + [
      ['OK', 'Apri / riproduci / pausa'], ['Frecce', 'Muoversi tra le schede'], ['◀ ▶ a video', 'Indietro / avanti 10 s'],
      ['⏪ ⏩', 'Indietro / avanti 60 s'], ['CH+ / CH−', 'Elemento successivo / precedente'], ['ROSSO', 'Torna alla home'],
      ['VERDE', 'Coda di riproduzione'], ['GIALLO', 'Sottotitoli'], ['BLU', 'Opzioni (tracce audio a video)'],
      ['INFO', 'Mostra i comandi'], ['Indietro', 'Chiudi / cartella precedente']
    ].map(function (r) { return '<tr><td><b>' + r[0] + '</b></td><td>' + r[1] + '</td></tr>'; }).join('') + '</table>', items: [{ label: 'Chiudi', fn: function () {} }] });
  }
  function aboutPanel() {
    panel('MedioPlayer ' + VERSION, { html: '<div class="about"><img src="img/logo.png" alt=""></div><p>Lettore multimediale per TV LG webOS: chiavette USB, server DLNA/UPnP, Jellyfin, Emby, Plex, WebDAV, flussi di rete e playlist.</p><p>I formati riproducibili dipendono dai decodificatori della TV.</p>', items: [{ label: 'Chiudi', fn: function () {} }] });
  }

  /* ================= Pannello laterale e moduli ================= */
  var panelReturn = null;
  function panel(title, opts) {
    if ($('panel').classList.contains('hidden')) panelReturn = document.activeElement;
    $('pnTitle').textContent = title; var b = $('pnBody'); b.innerHTML = ''; b.scrollTop = 0;
    if (opts.html) { var d = el('div'); d.innerHTML = opts.html; b.appendChild(d); }
    (opts.items || []).forEach(function (it) {
      var bt = el('button', 'pi f' + (it.sel ? ' sel' : '')); bt.innerHTML = it.icon ? svgIcon(it.icon) : ''; bt.appendChild(document.createTextNode(it.label));
      bt._fn = function () { if (!it.keep) closePanel(true); it.fn(); }; b.appendChild(bt);
    });
    $('panel').classList.remove('hidden'); showUi(true);
    var first = b.querySelector('input,.f'); if (first) first.focus();
  }
  function closePanel(silent) {
    $('panel').classList.add('hidden');
    if (panelReturn && document.body.contains(panelReturn) && panelReturn.offsetParent !== null) panelReturn.focus();
    else if (S.screen === 'player') focusPlayer();
    if (S.screen === 'player') showUi();
  }
  function form(title, fields, cb, extraItems) {
    panel(title, {});
    var b = $('pnBody');
    fields.forEach(function (f) {
      b.appendChild(el('label', '', f.label));
      var i = el('input', 'f'); i.type = f.type || 'text'; i.value = f.value || ''; i.id = 'fld_' + f.id; i.setAttribute('autocomplete', 'off'); b.appendChild(i);
    });
    var ok = el('button', 'pi f'); ok.innerHTML = svgIcon('play'); ok.appendChild(document.createTextNode('Conferma'));
    ok._fn = function () { var res = {}; fields.forEach(function (f) { res[f.id] = $('fld_' + f.id).value; }); closePanel(true); cb(res); };
    b.appendChild(ok);
    (extraItems || []).forEach(function (it) { var bt = el('button', 'pi f'); bt.innerHTML = svgIcon(it.icon); bt.appendChild(document.createTextNode(it.label)); bt._fn = function () { closePanel(true); it.fn(); }; b.appendChild(bt); });
    var first = b.querySelector('input'); if (first) first.focus();
  }

  /* ================= Navigazione col telecomando ================= */
  function scope() {
    if (!$('panel').classList.contains('hidden')) return $('panel');
    return $(S.screen);
  }
  function focusables() { return Array.prototype.filter.call(scope().querySelectorAll('.f'), function (e) { return e.offsetParent !== null; }); }
  function ensureVisible(e) {
    var p = e.parentNode;
    while (p && p !== document.body) {
      if (p.classList && p.classList.contains('hscroll')) {
        var l = e.offsetLeft - p.offsetLeft, pad = 80;
        if (l - pad < p.scrollLeft) p.scrollLeft = Math.max(0, l - pad);
        else if (l + e.offsetWidth + pad > p.scrollLeft + p.clientWidth) p.scrollLeft = l + e.offsetWidth + pad - p.clientWidth;
      }
      if (p.classList && p.classList.contains('vscroll')) {
        var r = e.getBoundingClientRect(), pr = p.getBoundingClientRect(), m = 40;
        if (r.top - m < pr.top) p.scrollTop -= (pr.top - r.top + m);
        else if (r.bottom + m > pr.bottom) p.scrollTop += (r.bottom - pr.bottom + m);
      }
      p = p.parentNode;
    }
  }
  function move(dir) {
    var cur = document.activeElement, list = focusables();
    if (!list.length) return;
    if (list.indexOf(cur) < 0) { list[0].focus(); ensureVisible(list[0]); return; }
    // nelle righe orizzontali: sinistra/destra restano nella riga
    var r = cur.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, best = null, bd = 1e12;
    var row = cur.closest('.hscroll');
    list.forEach(function (e) {
      if (e === cur) return;
      if ((dir === K.LEFT || dir === K.RIGHT) && row && e.closest('.hscroll') !== row) return;
      var q = e.getBoundingClientRect(), x = q.left + q.width / 2, y = q.top + q.height / 2;
      var dx = x - cx, dy = y - cy;
      var ok = dir === K.LEFT ? dx < -10 : dir === K.RIGHT ? dx > 10 : dir === K.UP ? dy < -10 : dy > 10;
      if (!ok) return;
      var horiz = dir === K.LEFT || dir === K.RIGHT;
      var d = horiz ? Math.abs(dx) + Math.abs(dy) * 4 : Math.abs(dy) * 1 + Math.abs(dx) * (row ? 0.3 : 2);
      if ((dir === K.UP || dir === K.DOWN) && row && e.closest('.hscroll') === row) return;
      if (d < bd) { bd = d; best = e; }
    });
    if ((dir === K.UP || dir === K.DOWN) && row && best) {
      // passando a un'altra riga: prendi la scheda più vicina in orizzontale in quella riga
      var targetRow = best.closest('.hscroll');
      if (targetRow) {
        var cands = Array.prototype.slice.call(targetRow.querySelectorAll('.f')), bx = 1e9;
        cands.forEach(function (e) { var q = e.getBoundingClientRect(), dx = Math.abs(q.left - r.left); if (dx < bx) { bx = dx; best = e; } });
      }
    }
    if (best) { best.focus(); ensureVisible(best); }
  }

  document.addEventListener('focusin', function (e) {
    var t = e.target;
    if (t.classList && t.classList.contains('card') && S.screen === 'browser') onFocusCard(t);
  });
  function press(t) {
    if (!t) return;
    if (t._fn) return t._fn();
    if (t.classList.contains('card')) return activate(t);
    if (t.id === 'seek') return togglePlay();
  }
  document.addEventListener('click', function (e) { var t = e.target.closest('.f'); if (t) press(t); });
  document.addEventListener('mousemove', function () { if (S.screen === 'player') showUi(); });
  var wheelT = 0;
  function onWheel(e) {
    var dy = e.deltaY !== undefined ? e.deltaY : -(e.wheelDelta || 0);
    if (!dy) return;
    e.preventDefault();
    var now = Date.now(); if (now - wheelT < 160) return; wheelT = now;
    var pOpen = !$('panel').classList.contains('hidden');
    if (S.moving && S.screen === 'home') return moveFav(dy > 0 ? 1 : -1);
    if (S.screen === 'player' && !pOpen) { showUi(); return; }
    var ae = document.activeElement, list = focusables();
    if (list.indexOf(ae) < 0 && list[0]) { list[0].focus(); ensureVisible(list[0]); return; }
    move(dy > 0 ? K.DOWN : K.UP);
  }
  document.addEventListener('wheel', onWheel, { passive: false });
  document.addEventListener('mousewheel', function (e) { if (!('onwheel' in document)) onWheel(e); }, false);

  // Il video non deve mai prendere il fuoco: sulle TV LG l'elemento video può trattenere i tasti
  v.tabIndex = -1; v.setAttribute('tabindex', '-1');
  v.addEventListener('focus', function () { v.blur(); focusPlayer(); });
  setInterval(function () {
    var ae = document.activeElement;
    if (S.screen === 'player' && $('panel').classList.contains('hidden') && (!ae || ae === document.body || ae === v || !$('player').contains(ae))) focusPlayer();
  }, 1000);
  var keyDiag = false, lastKeyT = 0, lastKeyC = 0;
  window.addEventListener('keydown', function (e) {
    // alcune TV inviano lo stesso tasto due volte (finestra e documento): lo gestiamo una sola volta
    if (e._mpDone) return; e._mpDone = true;
    if (keyDiag) osd('Tasto: ' + e.keyCode + (e.key ? ' (' + e.key + ')' : ''), 1500);
    var k = e.keyCode, ae = document.activeElement, pOpen = !$('panel').classList.contains('hidden');
    if (ae && ae.tagName === 'INPUT') {
      if (k === K.OK) { e.preventDefault(); var fs = focusables(), ix = fs.indexOf(ae); if (fs[ix + 1]) fs[ix + 1].focus(); return; }
      if (k !== K.UP && k !== K.DOWN && k !== K.BACK && k !== K.ESC) return;
    }
    if (S.moving && S.screen === 'home' && !pOpen) {
      e.preventDefault();
      if (k === K.LEFT) moveFav(-1); else if (k === K.RIGHT) moveFav(1);
      else if (k === K.OK || k === K.BACK || k === K.ESC || k === K.BKSP) endMove();
      return;
    }
    var inPlayer = S.screen === 'player' && !pOpen;
    switch (k) {
      case K.BACK: case K.ESC: case K.BKSP:
        if (k === K.BKSP && ae && ae.tagName === 'INPUT') return;
        e.preventDefault();
        if (pOpen) return closePanel();
        if (S.screen === 'player') { if (!uiHidden() && !v.paused) { $('player').classList.add('idle'); return; } return exitPlayer(); }
        if (S.screen === 'browser') return goBack();
        if (PLATFORM === 'webos') { if (window.webOS && webOS.platformBack) webOS.platformBack(); else window.close(); }
        return;
      case K.RED: if (S.screen === 'player') stopPlayer(); closePanel(); goHome(); break;
      case K.GREEN: if (S.screen === 'player') queuePanel(); else openNode({ src: 'queue', title: 'Coda di riproduzione' }); break;
      case K.YELLOW: if (S.screen === 'player') subMenu(); else if (S.screen === 'home') openNode({ src: 'favs', title: 'Preferiti' }); break;
      case K.BLUE: if (S.screen === 'player') audioMenu(); else itemOptions(ae && ae.classList.contains('card') ? ae : null); break;
      case K.PLAY: if (S.screen === 'player') { var p = v.play(); if (p && p.catch) p.catch(function () {}); } break;
      case K.PAUSE: if (S.screen === 'player') v.pause(); break;
      case K.PLAYPAUSE: if (S.screen === 'player') togglePlay(); break;
      case K.STOP: if (S.screen === 'player') exitPlayer(); break;
      case K.FF: if (S.screen === 'player') seekBy(60); break;
      case K.RW: if (S.screen === 'player') seekBy(-60); break;
      case K.CH_UP: if (S.screen === 'player') next(); break;
      case K.CH_DOWN: if (S.screen === 'player') prev(); break;
      case K.INFO: if (S.screen === 'player') { showUi(); focusPlayer(); } else itemOptions(ae && ae.classList.contains('card') ? ae : null); break;
      case K.LEFT: case K.RIGHT: case K.UP: case K.DOWN:
        if (inPlayer && uiHidden()) {
          var it = S.queue[S.qi];
          if (it && it.kind === 'image') { if (k === K.LEFT) prev(); else if (k === K.RIGHT) next(); else showUi(); }
          else if (k === K.LEFT) { focusPlayer(); seekBy(-10); } else if (k === K.RIGHT) { focusPlayer(); seekBy(10); }
          else { showUi(); focusPlayer(); }
        } else if (inPlayer && (!ae || ae.id === 'seek' || !$('player').contains(ae)) && (k === K.LEFT || k === K.RIGHT)) { focusPlayer(); seekBy(k === K.LEFT ? -10 : 10); }
        else if (inPlayer && (!ae || !$('player').contains(ae))) { focusPlayer(); showUi(); }
        else { move(k); if (inPlayer) showUi(); }
        break;
      case K.OK:
        if (inPlayer && (uiHidden() || !ae || !ae.classList.contains('f') || ae.id === 'seek')) { togglePlay(); break; }
        press(ae && ae.classList.contains('f') ? ae : null);
        break;
      default: return;
    }
    e.preventDefault();
  }, true);

  // Chiamato dal tasto Indietro di Android: true se gestito, false per chiudere l'app
  window.MP_back = function () {
    if (!$('panel').classList.contains('hidden')) { closePanel(); return true; }
    if (S.moving) { endMove(); return true; }
    if (S.screen === 'player') { exitPlayer(); return true; }
    if (S.screen === 'browser') { goBack(); return true; }
    return false;
  };
  // Tocco: pressione lunga su una scheda = opzioni (come il tasto BLU)
  document.addEventListener('contextmenu', function (e) {
    var c = e.target.closest && e.target.closest('.card');
    e.preventDefault(); if (c) itemOptions(c);
  });
  // L'interfaccia è disegnata a 1920x1080: su Windows si adatta alla finestra e sui televisori
  // o monitor webOS che danno all'app uno schermo più piccolo (es. 1280x720) si rimpicciolisce
  function fitScreen() {
    var w = window.innerWidth, h = window.innerHeight;
    if (!w || !h) return;
    if (PLATFORM === 'webos' && Math.abs(w - 1920) < 40 && Math.abs(h - 1080) < 40) { document.body.style.webkitTransform = document.body.style.transform = ''; return; }
    document.documentElement.classList.add('p-scaled');
    var sc = Math.min(w / 1920, h / 1080);
    var tr = 'translate(' + Math.round((w - 1920 * sc) / 2) + 'px,' + Math.round((h - 1080 * sc) / 2) + 'px) scale(' + sc + ')';
    document.body.style.webkitTransform = tr; document.body.style.transform = tr;
  }
  if (PLATFORM === 'desktop' || PLATFORM === 'webos') { window.addEventListener('resize', fitScreen); fitScreen(); }
  if (PLATFORM === 'desktop') {
    document.addEventListener('mouseover', function (e) { var t = e.target.closest && e.target.closest('.f'); if (t && t !== document.activeElement && $(S.screen).contains(t)) t.focus(); });
    document.addEventListener('dblclick', function (e) { if (S.screen === 'player') luna('fullscreen', {}, function () {}); });
  }

  /* ================= Avvio ================= */
  function tick() {
    var d = new Date(), t = (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes();
    $('clock').textContent = t; $('clock2').textContent = t;
  }
  tick(); setInterval(tick, 15000);
  buildButtons();
  v.volume = 1;
  startProxy();
  renderHome();
  // La schermata iniziale resta finché il logo non è caricato (le TV più vecchie sono lente), al massimo 4 s
  (function () {
    var sp = $('splash'), im = $('splashImg'), t0 = Date.now(), done = false;
    function hide() {
      if (done) return; done = true;
      setTimeout(function () { sp.classList.add('out'); if (sp.parentNode) sp.parentNode.removeChild(sp); renderHome(); }, Math.max(0, 1400 - (Date.now() - t0)));
    }
    if (!im || im.complete) hide(); else { im.onload = hide; im.onerror = hide; }
    setTimeout(hide, 4000);
  })();
  try {
    var lp = window.PalmSystem && JSON.parse(PalmSystem.launchParams || '{}');
    if (lp && lp.target) playList([{ name: nameOf(lp.target), url: lp.target, kind: kindOf(lp.target) }], 0);
  } catch (e) {}
  // Riapertura dall'elenco app mentre MedioPlayer è in background: webOS (soprattutto la 3.x)
  // la riporta in primo piano solo se l'app lo chiede con PalmSystem.activate()
  function bringToFront() { try { if (window.PalmSystem && PalmSystem.activate) PalmSystem.activate(); } catch (e) {} }
  document.addEventListener('webOSRelaunch', function (ev) {
    bringToFront();
    try { var p = ev.detail || {}; if (p.target) playList([{ name: nameOf(p.target), url: p.target, kind: kindOf(p.target) }], 0); } catch (e) {}
    setTimeout(function () { if (S.screen === 'player') focusPlayer(); else { var c = document.querySelector('.card'); if (c && (!document.activeElement || document.activeElement === document.body)) c.focus(); } }, 300);
  });
})();

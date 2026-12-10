/* Servizio di MedioPlayer: periferiche USB, server multimediali (DLNA/UPnP, Jellyfin,
   Emby, Plex, WebDAV), proxy HTTP locale per i flussi che richiedono autenticazione.
   ES5 puro: deve girare anche con il Node.js 0.12 delle TV webOS 3. */
var Service = require('webos-service');
var fs = require('fs'), path = require('path');
var dgram = require('dgram'), http = require('http'), https = require('https'), url = require('url');
var svc = new Service('com.conemedia.player.service');

var MEDIA = /\.(mkv|mp4|m4v|mov|avi|webm|ts|m2ts|mts|mpg|mpeg|wmv|flv|3gp|vob|divx|xvid|ogv|mp3|aac|flac|wav|ogg|m4a|opus|wma|ac3|dts|alac|ape|aiff|mka|m3u|m3u8|pls|srt|vtt|ass|ssa|sub|jpg|jpeg|png|gif|bmp|webp)$/i;
var ROOTS = ['/tmp/usb', '/media/usb', '/mnt/usb', '/media/internal', '/media/multimedia', '/mnt/lg/user'];
function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } }
function mkBuf(s) { return Buffer.from ? Buffer.from(s) : new Buffer(s); }

/* ---------------- Periferiche USB ---------------- */
function scanRoots() {
  var out = [];
  ROOTS.forEach(function (r) {
    if (!isDir(r)) return;
    try {
      fs.readdirSync(r).forEach(function (d) {
        var p = path.join(r, d);
        if (!isDir(p)) return;
        var subs = [];
        try { subs = fs.readdirSync(p).filter(function (s) { return /^sd[a-z]\d*$/.test(s) && isDir(path.join(p, s)); }); } catch (e) {}
        if (subs.length) subs.forEach(function (s) { out.push({ name: 'USB ' + s, path: path.join(p, s) }); });
        else out.push({ name: d, path: p });
      });
    } catch (e) {}
  });
  return out;
}

svc.register('roots', function (msg) {
  var done = false, found = [], debug = [];
  function finish() {
    if (done) return; done = true;
    var seen = {};
    found = found.concat(scanRoots()).filter(function (x) { if (seen[x.path]) return false; seen[x.path] = 1; return true; });
    msg.respond({ returnValue: true, roots: found, debug: debug });
  }
  try {
    svc.call('luna://com.webos.service.pdm/getAttachedStorageDeviceList', { subscribe: false }, function (m) {
      var p = m.payload || {};
      debug.push('pdm:' + (p.returnValue ? 'ok' : (p.errorText || 'errore')));
      (p.storageDeviceList || []).forEach(function (dev) {
        (dev.storageDriveList || []).forEach(function (drv) {
          var mp = drv.mountName || drv.mountPath;
          if (mp && isDir(mp)) found.push({ name: (dev.userDefinedName || dev.deviceName || 'USB') + (drv.volumeLabel ? ' – ' + drv.volumeLabel : ''), path: mp });
          else if (mp) debug.push('non accessibile: ' + mp);
        });
      });
      finish();
    });
  } catch (e) { debug.push('pdm exc: ' + e.message); }
  setTimeout(finish, 3000);
});

svc.register('list', function (msg) {
  var dir = msg.payload.path;
  try {
    var items = fs.readdirSync(dir).filter(function (n) { return n[0] !== '.'; }).map(function (n) {
      var p = path.join(dir, n), st; try { st = fs.statSync(p); } catch (e) { return null; }
      if (st.isDirectory()) return { name: n, path: p, dir: true };
      if (MEDIA.test(n)) return { name: n, path: p, dir: false, size: st.size, mtime: st.mtime.getTime() };
      return null;
    }).filter(Boolean).sort(function (a, b) { return (b.dir - a.dir) || (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1); });
    msg.respond({ returnValue: true, items: items });
  } catch (e) { msg.respond({ returnValue: false, errorText: e.message }); }
});

svc.register('readText', function (msg) {
  try { msg.respond({ returnValue: true, text: fs.readFileSync(msg.payload.path, 'utf8') }); }
  catch (e) { msg.respond({ returnValue: false, errorText: e.message }); }
});

/* ---------------- HTTP generico ---------------- */
function httpReq(u, opts, cb) {
  var o = url.parse(u), called = false, lib = o.protocol === 'https:' ? https : http;
  function once(e, r) { if (!called) { called = true; cb(e, r); } }
  var headers = opts.headers || {};
  if (opts.body) headers['Content-Length'] = Buffer.byteLength(opts.body);
  var req = lib.request({ hostname: o.hostname, port: o.port || (lib === https ? 443 : 80), path: o.path,
    method: opts.method || (opts.body ? 'POST' : 'GET'), headers: headers, rejectUnauthorized: false }, function (res) {
    var chunks = [];
    res.on('data', function (c) { chunks.push(c); });
    res.on('end', function () { once(null, { status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }); });
  });
  req.on('error', function (e) { once(e); });
  req.setTimeout(opts.timeout || 8000, function () { req.abort(); once(new Error('timeout')); });
  if (opts.body) req.write(opts.body);
  req.end();
}

// Usato dall'app per le API di Jellyfin, Emby e Plex (evita i limiti CORS del browser della TV)
svc.register('http', function (msg) {
  var p = msg.payload;
  httpReq(p.url, { method: p.method, headers: p.headers, body: p.body, timeout: p.timeout }, function (err, r) {
    if (err) return msg.respond({ returnValue: false, errorText: err.message });
    msg.respond({ returnValue: true, status: r.status, text: r.text });
  });
});

/* ---------------- Proxy locale per flussi autenticati (WebDAV) ---------------- */
var proxy = null, proxyPort = 0;
function startProxy(cb) {
  if (proxy) return cb(proxyPort);
  proxy = http.createServer(function (req, res) {
    var q = url.parse(req.url, true).query, target = q.u;
    if (!target) { res.writeHead(400); return res.end(); }
    var o = url.parse(target), lib = o.protocol === 'https:' ? https : http, h = {};
    if (req.headers.range) h.Range = req.headers.range;
    if (q.a) h.Authorization = 'Basic ' + q.a;
    var up = lib.request({ hostname: o.hostname, port: o.port || (lib === https ? 443 : 80), path: o.path, method: req.method, headers: h, rejectUnauthorized: false }, function (ur) {
      var out = {};
      ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified'].forEach(function (k) { if (ur.headers[k]) out[k] = ur.headers[k]; });
      out['Access-Control-Allow-Origin'] = '*';
      res.writeHead(ur.statusCode, out); ur.pipe(res);
    });
    up.on('error', function () { try { res.writeHead(502); res.end(); } catch (e) {} });
    req.on('close', function () { try { up.abort(); } catch (e) {} });
    up.end();
  });
  proxy.on('error', function () { proxy = null; cb(0); });
  proxy.listen(0, '127.0.0.1', function () { proxyPort = proxy.address().port; cb(proxyPort); });
}
// L'app resta iscritta a questo metodo: finché l'iscrizione è aperta il servizio resta attivo
svc.register('serve', function (msg) {
  startProxy(function (port) { msg.respond({ returnValue: !!port, port: port, subscribed: !!msg.isSubscription }); });
}, function () { /* iscrizione chiusa */ });

/* ---------------- Ricerca server in rete ---------------- */
function tag(xml, name) { var m = new RegExp('<(?:[\\w-]+:)?' + name + '\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?' + name + '>', 'i').exec(xml); return m ? m[1].trim() : ''; }
function unesc(s) { return (s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'").replace(/&amp;/g, '&'); }

function ssdp(timeMs, cb) {
  var locs = {}, sock;
  try { sock = dgram.createSocket('udp4'); } catch (e) { return cb([]); }
  var search = mkBuf(['M-SEARCH * HTTP/1.1', 'HOST: 239.255.255.250:1900', 'MAN: "ssdp:discover"', 'MX: 2',
    'ST: urn:schemas-upnp-org:device:MediaServer:1', '', ''].join('\r\n'));
  sock.on('message', function (m) { var l = /LOCATION:\s*(\S+)/i.exec(m.toString()); if (l) locs[l[1]] = 1; });
  sock.on('error', function () {});
  sock.bind(0, function () {
    try { sock.setMulticastTTL(4); } catch (e) {}
    [0, 500, 1000].forEach(function (d) { setTimeout(function () { try { sock.send(search, 0, search.length, 1900, '239.255.255.250'); } catch (e) {} }, d); });
  });
  setTimeout(function () {
    try { sock.close(); } catch (e) {}
    var list = Object.keys(locs), left = list.length, servers = [];
    if (!left) return cb([]);
    list.forEach(function (loc) {
      httpReq(loc, { timeout: 5000 }, function (err, r) {
        if (!err && r && r.text) {
          var xml = r.text, icon = '';
          var im = /<icon>[\s\S]*?<url>([^<]+)<\/url>[\s\S]*?<\/icon>/i.exec(xml); if (im) icon = url.resolve(loc, unesc(im[1].trim()));
          xml.split(/<service>/i).slice(1).forEach(function (s) {
            if (/ContentDirectory/i.test(tag(s, 'serviceType')))
              servers.push({ type: 'dlna', name: unesc(tag(xml, 'friendlyName')) || loc, control: url.resolve(loc, unesc(tag(s, 'controlURL'))), icon: icon, id: unesc(tag(xml, 'UDN')) || loc });
          });
        }
        if (--left === 0) cb(servers);
      });
    });
  }, timeMs);
}

function broadcastProbe(port, message, timeMs, parse, cb) {
  var found = [], sock;
  try { sock = dgram.createSocket('udp4'); } catch (e) { return cb([]); }
  sock.on('message', function (m, rinfo) { try { var x = parse(m.toString(), rinfo); if (x) found.push(x); } catch (e) {} });
  sock.on('error', function () {});
  sock.bind(0, function () {
    try { sock.setBroadcast(true); } catch (e) {}
    var b = mkBuf(message);
    try { sock.send(b, 0, b.length, port, '255.255.255.255'); } catch (e) {}
  });
  setTimeout(function () { try { sock.close(); } catch (e) {} cb(found); }, timeMs);
}

svc.register('discover', function (msg) {
  var all = [], pending = 4;
  function add(list) { all = all.concat(list); if (--pending === 0) msg.respond({ returnValue: true, servers: all }); }
  ssdp(2500, add);
  broadcastProbe(7359, 'who is JellyfinServer?', 2500, function (t) {
    var j = JSON.parse(t); return { type: 'jellyfin', name: j.Name, url: j.Address, id: j.Id };
  }, add);
  broadcastProbe(7359, 'who is EmbyServer?', 2500, function (t) {
    var j = JSON.parse(t); return { type: 'emby', name: j.Name, url: j.Address, id: j.Id };
  }, add);
  broadcastProbe(32414, 'M-SEARCH * HTTP/1.1\r\n\r\n', 2500, function (t, ri) {
    var n = /Name:\s*(.+)/i.exec(t), port = /Port:\s*(\d+)/i.exec(t), id = /Resource-Identifier:\s*(\S+)/i.exec(t);
    return { type: 'plex', name: n ? n[1].trim() : 'Plex', url: 'http://' + ri.address + ':' + (port ? port[1] : '32400'), id: id ? id[1] : ri.address };
  }, add);
});

/* ---------------- DLNA: navigazione cartelle ---------------- */
function attr(s, name) { var m = new RegExp('\\b' + name + '="([^"]*)"', 'i').exec(s); return m ? unesc(m[1]) : ''; }
function dur(s) { if (!s) return 0; var p = s.split(':'); return p.length === 3 ? (+p[0]) * 3600 + (+p[1]) * 60 + parseFloat(p[2]) : 0; }

svc.register('dlnaBrowse', function (msg) {
  var id = msg.payload.id || '0', start = msg.payload.start || 0;
  var body = '<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>' +
    '<u:Browse xmlns:u="urn:schemas-upnp-org:service:ContentDirectory:1"><ObjectID>' + id.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</ObjectID>' +
    '<BrowseFlag>BrowseDirectChildren</BrowseFlag><Filter>*</Filter><StartingIndex>' + start + '</StartingIndex><RequestedCount>300</RequestedCount><SortCriteria></SortCriteria></u:Browse></s:Body></s:Envelope>';
  httpReq(msg.payload.control, { body: body, headers: {
    'Content-Type': 'text/xml; charset="utf-8"',
    'SOAPACTION': '"urn:schemas-upnp-org:service:ContentDirectory:1#Browse"' } }, function (err, r) {
    if (err) return msg.respond({ returnValue: false, errorText: err.message });
    var xml = r.text, didl = unesc(tag(xml, 'Result')), items = [];
    var total = +tag(xml, 'TotalMatches') || 0, returned = +tag(xml, 'NumberReturned') || 0;
    var re = /<(container|item)\b([^>]*)>([\s\S]*?)<\/\1>/g, m;
    while ((m = re.exec(didl))) {
      var body2 = m[3], title = unesc(tag(body2, 'title')), art = unesc(tag(body2, 'albumArtURI'));
      var cls = tag(body2, 'class');
      if (m[1] === 'container') { items.push({ dir: true, id: attr(m[2], 'id'), name: title, thumb: art, count: +attr(m[2], 'childCount') || 0 }); continue; }
      var resRe = /<res\b([^>]*)>([^<]*)<\/res>/gi, rm, main = null, subs = [], thumb = art;
      while ((rm = resRe.exec(body2))) {
        var pi = attr(rm[1], 'protocolInfo'), u = unesc(rm[2]).trim();
        if (/text\/(srt|vtt)|application\/x-subrip|smi/i.test(pi)) subs.push(u);
        else if (/image\//i.test(pi) && !/image/i.test(cls)) { if (!thumb) thumb = u; }
        else if (!main) main = { url: u, size: +attr(rm[1], 'size') || 0, duration: dur(attr(rm[1], 'duration')), resolution: attr(rm[1], 'resolution'), mime: (pi.split(':')[2] || '') };
      }
      var cap = /captionInfo(?:Ex)?[^>]*>([^<]+)</i.exec(body2); if (cap) subs.push(unesc(cap[1]).trim());
      if (!main) continue;
      var kind = /audio/i.test(cls) ? 'audio' : /image/i.test(cls) ? 'image' : 'video';
      items.push({ dir: false, name: title, url: main.url, size: main.size, duration: main.duration, resolution: main.resolution, mime: main.mime,
        kind: kind, thumb: thumb || (kind === 'image' ? main.url : ''), subs: subs,
        artist: unesc(tag(body2, 'artist') || tag(body2, 'creator')), album: unesc(tag(body2, 'album')), date: tag(body2, 'date') });
    }
    msg.respond({ returnValue: true, items: items, total: total, next: start + returned < total ? start + returned : 0 });
  });
});

/* ---------------- WebDAV ---------------- */
svc.register('webdavList', function (msg) {
  var p = msg.payload, h = { Depth: '1', 'Content-Type': 'application/xml' };
  if (p.auth) h.Authorization = 'Basic ' + p.auth;
  var body = '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:displayname/><d:resourcetype/><d:getcontentlength/><d:getcontenttype/><d:getlastmodified/></d:prop></d:propfind>';
  httpReq(p.url, { method: 'PROPFIND', headers: h, body: body }, function (err, r) {
    if (err) return msg.respond({ returnValue: false, errorText: err.message });
    if (r.status === 401) return msg.respond({ returnValue: false, errorText: 'Nome utente o password errati' });
    if (r.status >= 400) return msg.respond({ returnValue: false, errorText: 'Errore HTTP ' + r.status });
    var self = url.parse(p.url).pathname.replace(/\/+$/, ''), items = [];
    r.text.split(/<(?:[\w-]+:)?response\b[^>]*>/i).slice(1).forEach(function (blk) {
      var href = unesc(tag(blk, 'href')); if (!href) return;
      var full = url.resolve(p.url, href), pth = url.parse(full).pathname.replace(/\/+$/, '');
      if (pth === self) return;
      var name = tag(blk, 'displayname') || decodeURIComponent(pth.split('/').pop());
      var dir = /<(?:[\w-]+:)?collection\b/i.test(blk);
      if (!dir && !MEDIA.test(name) && !/^(video|audio|image)\//i.test(tag(blk, 'getcontenttype'))) return;
      items.push({ dir: dir, name: unesc(name), url: dir ? full.replace(/\/?$/, '/') : full, size: +tag(blk, 'getcontentlength') || 0 });
    });
    items.sort(function (a, b) { return (b.dir - a.dir) || (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1); });
    msg.respond({ returnValue: true, items: items });
  });
});

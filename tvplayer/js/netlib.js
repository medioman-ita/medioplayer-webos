/* MedioPlayer – logica di rete comune a webOS, Windows e Android.
   Non usa nulla di specifico della piattaforma: riceve due "primitive":
     prims.http({url, method, headers, body, timeout}, cb(err, {status, text}))
     prims.udp({address, port, message, timeMs, broadcast}, cb([{text, address}]))
   ES5 puro (gira anche nel Node.js 0.12 delle TV webOS 3 e nei WebView Android). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MPNet = factory();
})(this, function () {
  'use strict';
  var MEDIA = /\.(mkv|mp4|m4v|mov|avi|webm|ts|m2ts|mts|mpg|mpeg|wmv|flv|3gp|vob|divx|xvid|ogv|mp3|aac|flac|wav|ogg|m4a|opus|wma|ac3|dts|alac|ape|aiff|mka|m3u|m3u8|pls|srt|vtt|ass|ssa|sub|jpg|jpeg|png|gif|bmp|webp)$/i;

  function resolve(base, rel) {
    if (typeof URL === 'function') { try { return new URL(rel, base).href; } catch (e) {} }
    try { return require('url').resolve(base, rel); } catch (e) { return rel; }
  }
  function pathOf(u) { var m = /^[a-z]+:\/\/[^\/]+(\/[^?#]*)?/i.exec(u); return (m && m[1]) || '/'; }
  function tag(xml, name) { var m = new RegExp('<(?:[\\w-]+:)?' + name + '\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?' + name + '>', 'i').exec(xml); return m ? m[1].trim() : ''; }
  function unesc(s) { return (s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'").replace(/&amp;/g, '&'); }
  function attr(s, name) { var m = new RegExp('\\b' + name + '="([^"]*)"', 'i').exec(s); return m ? unesc(m[1]) : ''; }
  function dur(s) { if (!s) return 0; var p = s.split(':'); return p.length === 3 ? (+p[0]) * 3600 + (+p[1]) * 60 + parseFloat(p[2]) : 0; }
  function safeDecode(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }

  /* ---------- Ricerca server in rete ---------- */
  function ssdp(prims, cb) {
    var msg = ['M-SEARCH * HTTP/1.1', 'HOST: 239.255.255.250:1900', 'MAN: "ssdp:discover"', 'MX: 2',
      'ST: urn:schemas-upnp-org:device:MediaServer:1', '', ''].join('\r\n');
    prims.udp({ address: '239.255.255.250', port: 1900, message: msg, timeMs: 2500, repeat: 3 }, function (resps) {
      var locs = {};
      (resps || []).forEach(function (r) { var l = /LOCATION:\s*(\S+)/i.exec(r.text); if (l) locs[l[1]] = 1; });
      var list = Object.keys(locs), left = list.length, servers = [];
      if (!left) return cb([]);
      list.forEach(function (loc) {
        prims.http({ url: loc, timeout: 5000 }, function (err, r) {
          if (!err && r && r.text) {
            var xml = r.text, icon = '';
            var im = /<icon>[\s\S]*?<url>([^<]+)<\/url>[\s\S]*?<\/icon>/i.exec(xml); if (im) icon = resolve(loc, unesc(im[1].trim()));
            xml.split(/<service>/i).slice(1).forEach(function (s) {
              if (/ContentDirectory/i.test(tag(s, 'serviceType')))
                servers.push({ type: 'dlna', name: unesc(tag(xml, 'friendlyName')) || loc, control: resolve(loc, unesc(tag(s, 'controlURL'))), icon: icon, id: unesc(tag(xml, 'UDN')) || loc });
            });
          }
          if (--left === 0) cb(servers);
        });
      });
    });
  }
  function discover(prims, payload, cb) {
    var all = [], pending = 4;
    function add(list) { all = all.concat(list || []); if (--pending === 0) cb({ returnValue: true, servers: all }); }
    ssdp(prims, add);
    function probe(msg, port, parse) {
      prims.udp({ address: '255.255.255.255', broadcast: true, port: port, message: msg, timeMs: 2500 }, function (resps) {
        var out = [];
        (resps || []).forEach(function (r) { try { var x = parse(r.text, r.address); if (x) out.push(x); } catch (e) {} });
        add(out);
      });
    }
    probe('who is JellyfinServer?', 7359, function (t) { var j = JSON.parse(t); return { type: 'jellyfin', name: j.Name, url: j.Address, id: j.Id }; });
    probe('who is EmbyServer?', 7359, function (t) { var j = JSON.parse(t); return { type: 'emby', name: j.Name, url: j.Address, id: j.Id }; });
    probe('M-SEARCH * HTTP/1.1\r\n\r\n', 32414, function (t, addr) {
      var n = /Name:\s*(.+)/i.exec(t), port = /Port:\s*(\d+)/i.exec(t), id = /Resource-Identifier:\s*(\S+)/i.exec(t);
      return { type: 'plex', name: n ? n[1].trim() : 'Plex', url: 'http://' + addr + ':' + (port ? port[1] : '32400'), id: id ? id[1] : addr };
    });
  }

  /* ---------- DLNA: contenuto di una cartella ---------- */
  function dlnaBrowse(prims, payload, cb) {
    var id = payload.id || '0', start = payload.start || 0;
    var body = '<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>' +
      '<u:Browse xmlns:u="urn:schemas-upnp-org:service:ContentDirectory:1"><ObjectID>' + id.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</ObjectID>' +
      '<BrowseFlag>BrowseDirectChildren</BrowseFlag><Filter>*</Filter><StartingIndex>' + start + '</StartingIndex><RequestedCount>300</RequestedCount><SortCriteria></SortCriteria></u:Browse></s:Body></s:Envelope>';
    prims.http({ url: payload.control, method: 'POST', body: body, headers: {
      'Content-Type': 'text/xml; charset="utf-8"',
      'SOAPACTION': '"urn:schemas-upnp-org:service:ContentDirectory:1#Browse"' } }, function (err, r) {
      if (err) return cb({ returnValue: false, errorText: String(err.message || err) });
      var xml = r.text || '', didl = unesc(tag(xml, 'Result')), items = [];
      var total = +tag(xml, 'TotalMatches') || 0, returned = +tag(xml, 'NumberReturned') || 0;
      var re = /<(container|item)\b([^>]*)>([\s\S]*?)<\/\1>/g, m;
      while ((m = re.exec(didl))) {
        var b2 = m[3], title = unesc(tag(b2, 'title')), art = unesc(tag(b2, 'albumArtURI')), cls = tag(b2, 'class');
        if (m[1] === 'container') { items.push({ dir: true, id: attr(m[2], 'id'), name: title, thumb: art, count: +attr(m[2], 'childCount') || 0 }); continue; }
        var resRe = /<res\b([^>]*)>([^<]*)<\/res>/gi, rm, main = null, subs = [], thumb = art;
        while ((rm = resRe.exec(b2))) {
          var pi = attr(rm[1], 'protocolInfo'), u = unesc(rm[2]).trim();
          if (/text\/(srt|vtt)|application\/x-subrip|smi/i.test(pi)) subs.push(u);
          else if (/image\//i.test(pi) && !/image/i.test(cls)) { if (!thumb) thumb = u; }
          else if (!main) main = { url: u, size: +attr(rm[1], 'size') || 0, duration: dur(attr(rm[1], 'duration')), resolution: attr(rm[1], 'resolution'), mime: (pi.split(':')[2] || '') };
        }
        var cap = /captionInfo(?:Ex)?[^>]*>([^<]+)</i.exec(b2); if (cap) subs.push(unesc(cap[1]).trim());
        if (!main) continue;
        var kind = /audio/i.test(cls) ? 'audio' : /image/i.test(cls) ? 'image' : 'video';
        items.push({ dir: false, name: title, url: main.url, size: main.size, duration: main.duration, resolution: main.resolution, mime: main.mime,
          kind: kind, thumb: thumb || (kind === 'image' ? main.url : ''), subs: subs,
          artist: unesc(tag(b2, 'artist') || tag(b2, 'creator')), album: unesc(tag(b2, 'album')), date: tag(b2, 'date') });
      }
      cb({ returnValue: true, items: items, total: total, next: start + returned < total ? start + returned : 0 });
    });
  }

  /* ---------- WebDAV ---------- */
  function webdavList(prims, payload, cb) {
    var h = { Depth: '1', 'Content-Type': 'application/xml' };
    if (payload.auth) h.Authorization = 'Basic ' + payload.auth;
    var body = '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:displayname/><d:resourcetype/><d:getcontentlength/><d:getcontenttype/><d:getlastmodified/></d:prop></d:propfind>';
    prims.http({ url: payload.url, method: 'PROPFIND', headers: h, body: body }, function (err, r) {
      if (err) return cb({ returnValue: false, errorText: String(err.message || err) });
      if (r.status === 401) return cb({ returnValue: false, errorText: 'Nome utente o password errati' });
      if (r.status >= 400) return cb({ returnValue: false, errorText: 'Errore HTTP ' + r.status });
      var self = pathOf(payload.url).replace(/\/+$/, ''), items = [];
      (r.text || '').split(/<(?:[\w-]+:)?response\b[^>]*>/i).slice(1).forEach(function (blk) {
        var href = unesc(tag(blk, 'href')); if (!href) return;
        var full = resolve(payload.url, href), pth = pathOf(full).replace(/\/+$/, '');
        if (pth === self || safeDecode(pth) === safeDecode(self)) return;
        var name = tag(blk, 'displayname') || safeDecode(pth.split('/').pop());
        var dir = /<(?:[\w-]+:)?collection\b/i.test(blk);
        if (!dir && !MEDIA.test(name) && !/^(video|audio|image)\//i.test(tag(blk, 'getcontenttype'))) return;
        items.push({ dir: dir, name: unesc(name), url: dir ? full.replace(/\/?$/, '/') : full, size: +tag(blk, 'getcontentlength') || 0 });
      });
      items.sort(function (a, b) { return (b.dir - a.dir) || (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1); });
      cb({ returnValue: true, items: items });
    });
  }

  return { MEDIA: MEDIA, discover: discover, dlnaBrowse: dlnaBrowse, webdavList: webdavList, tag: tag, unesc: unesc };
});

/* MedioPlayer – funzioni di sistema in Node.js, condivise da:
   - il servizio webOS (service/index.js)
   - l'app Windows (desktop/main.js)
   ES5 puro: deve girare anche con il Node.js 0.12 delle TV webOS 3. */
var fs = require('fs'), path = require('path');
var dgram = require('dgram'), http = require('http'), https = require('https'), url = require('url');
var net = require('./netlib.js');

function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } }
function mkBuf(s) { return Buffer.from ? Buffer.from(s) : new Buffer(s); }

/* ---------- primitive di rete ---------- */
function httpReq(opts, cb) {
  var o = url.parse(opts.url), called = false, lib = o.protocol === 'https:' ? https : http;
  function once(e, r) { if (!called) { called = true; cb(e, r); } }
  var headers = opts.headers || {};
  if (opts.body) headers['Content-Length'] = Buffer.byteLength(opts.body);
  var req;
  try {
    req = lib.request({ hostname: o.hostname, port: o.port || (lib === https ? 443 : 80), path: o.path,
      method: opts.method || (opts.body ? 'POST' : 'GET'), headers: headers, rejectUnauthorized: false }, function (res) {
      // segue i reindirizzamenti delle richieste GET
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && (!opts.method || opts.method === 'GET') && (opts._hops || 0) < 5) {
        res.resume();
        return httpReq({ url: url.resolve(opts.url, res.headers.location), headers: opts.headers, timeout: opts.timeout, _hops: (opts._hops || 0) + 1 }, once);
      }
      var chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () { once(null, { status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }); });
    });
  } catch (e) { return once(e); }
  req.on('error', function (e) { once(e); });
  req.setTimeout(opts.timeout || 8000, function () { req.abort(); once(new Error('timeout')); });
  if (opts.body) req.write(opts.body);
  req.end();
}

function udp(opts, cb) {
  var found = [], sock;
  try { sock = dgram.createSocket('udp4'); } catch (e) { return cb([]); }
  sock.on('message', function (m, rinfo) { found.push({ text: m.toString(), address: rinfo.address }); });
  sock.on('error', function () {});
  sock.bind(0, function () {
    try { if (opts.broadcast) sock.setBroadcast(true); else sock.setMulticastTTL(4); } catch (e) {}
    var b = mkBuf(opts.message), n = opts.repeat || 1;
    for (var i = 0; i < n; i++) setTimeout(function () { try { sock.send(b, 0, b.length, opts.port, opts.address); } catch (e) {} }, i * 500);
  });
  setTimeout(function () { try { sock.close(); } catch (e) {} cb(found); }, opts.timeMs || 2500);
}

var prims = { http: httpReq, udp: udp };

/* ---------- proxy locale per i flussi WebDAV con password ---------- */
var proxy = null, proxyPort = 0;
function startProxy(cb) {
  if (proxy && proxyPort) return cb(proxyPort);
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
  // Node 0.12 (webOS) chiude dopo 2 minuti le connessioni ferme: il lettore della TV
  // a volte tiene aperta a lungo la connessione dell'audio senza leggere, quindi niente limite
  proxy.setTimeout(0);
  proxy.on('error', function () { proxy = null; proxyPort = 0; cb(0); });
  proxy.listen(0, '127.0.0.1', function () { proxyPort = proxy.address().port; cb(proxyPort); });
}

/* ---------- file locali ---------- */
function listDir(dir) {
  return fs.readdirSync(dir).filter(function (n) { return n[0] !== '.' && n[0] !== '$'; }).map(function (n) {
    var p = path.join(dir, n), st; try { st = fs.statSync(p); } catch (e) { return null; }
    if (st.isDirectory()) return { name: n, path: p, dir: true };
    if (net.MEDIA.test(n)) return { name: n, path: p, dir: false, size: st.size, mtime: st.mtime.getTime() };
    return null;
  }).filter(Boolean).sort(function (a, b) { return (b.dir - a.dir) || (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1); });
}

/* Crea i gestori dei comandi. opts.roots(cb) restituisce le radici (USB, dischi). */
function createHandlers(opts) {
  return {
    roots: function (p, respond) { opts.roots(function (r) { respond(r); }); },
    list: function (p, respond) {
      try { respond({ returnValue: true, items: listDir(p.path) }); }
      catch (e) { respond({ returnValue: false, errorText: e.message }); }
    },
    readText: function (p, respond) {
      try { respond({ returnValue: true, text: fs.readFileSync(p.path, 'utf8') }); }
      catch (e) { respond({ returnValue: false, errorText: e.message }); }
    },
    http: function (p, respond) {
      httpReq({ url: p.url, method: p.method, headers: p.headers, body: p.body, timeout: p.timeout }, function (err, r) {
        if (err) return respond({ returnValue: false, errorText: err.message });
        respond({ returnValue: true, status: r.status, text: r.text });
      });
    },
    serve: function (p, respond) { startProxy(function (port) { respond({ returnValue: !!port, port: port }); }); },
    discover: function (p, respond) { net.discover(prims, p, respond); },
    dlnaBrowse: function (p, respond) { net.dlnaBrowse(prims, p, respond); },
    webdavList: function (p, respond) { net.webdavList(prims, p, respond); }
  };
}

module.exports = { createHandlers: createHandlers, isDir: isDir, prims: prims, startProxy: startProxy };

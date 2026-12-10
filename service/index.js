/* Servizio webOS di MedioPlayer: collega i comandi dell'app (luna://) alle funzioni
   comuni in nodecore.js e netlib.js. ES5 puro (Node.js 0.12 sulle TV webOS 3). */
var Service = require('webos-service');
var fs = require('fs'), path = require('path');
var core = require('./nodecore.js');
var svc = new Service('com.conemedia.player.service');

var ROOTS = ['/tmp/usb', '/media/usb', '/mnt/usb', '/media/internal', '/media/multimedia', '/mnt/lg/user'];
var isDir = core.isDir;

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

// Chiavette e dischi: gestore periferiche di webOS + cartelle note
function roots(cb) {
  var done = false, found = [], debug = [];
  function finish() {
    if (done) return; done = true;
    var seen = {};
    found = found.concat(scanRoots()).filter(function (x) { if (seen[x.path]) return false; seen[x.path] = 1; return true; });
    cb({ returnValue: true, roots: found, debug: debug });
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
}

var H = core.createHandlers({ roots: roots });
Object.keys(H).forEach(function (name) {
  if (name === 'serve') return;
  svc.register(name, function (msg) { H[name](msg.payload || {}, function (r) { msg.respond(r); }); });
});
// L'app resta iscritta a "serve": finché l'iscrizione è aperta il servizio resta attivo
svc.register('serve', function (msg) {
  H.serve({}, function (r) { r.subscribed = !!msg.isSubscription; msg.respond(r); });
}, function () {});

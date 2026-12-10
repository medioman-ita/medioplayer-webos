/* MedioPlayer per Windows (Electron).
   L'interfaccia è la stessa della TV (cartella app/), le funzioni di sistema sono in service/nodecore.js. */
const { app, BrowserWindow, ipcMain, Menu, shell } = require('electron');
const path = require('path'), fs = require('fs'), os = require('os');
const core = require('./service/nodecore.js');

// Dischi di Windows (C:, D:, chiavette...) e cartelle dell'utente
function roots(cb) {
  const out = [], home = os.homedir();
  [['Video', 'Videos'], ['Musica', 'Music'], ['Immagini', 'Pictures'], ['Download', 'Downloads']].forEach(([label, dir]) => {
    const p = path.join(home, dir); if (core.isDir(p)) out.push({ name: label, path: p });
  });
  if (process.platform === 'win32') {
    for (let c = 67; c <= 90; c++) { const d = String.fromCharCode(c) + ':\\'; if (core.isDir(d)) out.push({ name: 'Disco ' + String.fromCharCode(c) + ':', path: d }); }
    if (core.isDir('A:\\')) out.push({ name: 'Disco A:', path: 'A:\\' }); if (core.isDir('B:\\')) out.push({ name: 'Disco B:', path: 'B:\\' });
  } else {
    out.push({ name: 'Cartella personale', path: home });
    ['/media', '/mnt', '/Volumes'].forEach(p => { if (core.isDir(p)) out.push({ name: p, path: p }); });
  }
  cb({ returnValue: true, roots: out });
}
const handlers = core.createHandlers({ roots });

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 720, minWidth: 800, minHeight: 450,
    backgroundColor: '#140306', title: 'MedioPlayer', autoHideMenuBar: true,
    icon: path.join(__dirname, 'app', 'icon160.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, autoplayPolicy: 'no-user-gesture-required' }
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  // F11 o doppio clic sul video: schermo intero; i link esterni si aprono nel browser
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    if (input.type === 'keyDown' && input.key === 'F12' && input.control) win.webContents.openDevTools({ mode: 'detach' });
  });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

ipcMain.handle('mp-call', (e, method, params) => new Promise(resolve => {
  if (method === 'fullscreen') { win.setFullScreen(!win.isFullScreen()); return resolve({ returnValue: true }); }
  const h = handlers[method];
  if (!h) return resolve({ returnValue: false, errorText: 'Comando sconosciuto: ' + method });
  try { h(params || {}, resolve); } catch (err) { resolve({ returnValue: false, errorText: err.message }); }
}));

// Prova automatica usata dalla compilazione (GitHub Actions): avvia, controlla e chiude
if (process.argv.includes('--smoke-test')) {
  app.whenReady().then(() => {
    createWindow();
    const errors = [];
    win.webContents.on('console-message', (e, level, msg) => { if (level >= 3) errors.push(msg); });
    setTimeout(async () => {
      const info = await win.webContents.executeJavaScript(
        "JSON.stringify({platform: document.documentElement.className, cards: [].map.call(document.querySelectorAll('.card .lbl'), function(e){return e.textContent}), bridge: !!window.mpDesktop})");
      const r = await new Promise(res => handlers.roots({}, res));
      const shot = await win.webContents.capturePage();
      fs.writeFileSync(path.join(process.cwd(), 'smoke.png'), shot.toPNG());
      console.log('SMOKE ' + info);
      console.log('SMOKE roots ' + JSON.stringify(r.roots.map(x => x.name)));
      console.log('SMOKE errors ' + JSON.stringify(errors));
      app.exit(errors.length ? 1 : 0);
    }, 5000);
  });
} else {
  const single = app.requestSingleInstanceLock();
  if (!single) app.quit();
  else {
    app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
    app.whenReady().then(createWindow);
    app.on('window-all-closed', () => app.quit());
  }
}

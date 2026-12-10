// Ponte sicuro tra l'interfaccia (pagina) e le funzioni di sistema (main.js)
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('mpDesktop', {
  call: (method, params) => ipcRenderer.invoke('mp-call', method, params || {})
});

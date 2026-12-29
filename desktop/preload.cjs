const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('synkroDesktop', {
  platform: process.platform,
  prepareCapture: (mute) => ipcRenderer.invoke('prepare-capture', mute),
  shareTab: () => ipcRenderer.invoke('share-tab'),
});

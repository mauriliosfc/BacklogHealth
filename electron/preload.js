const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // Tema
  themeChanged: (theme) => ipcRenderer.send('theme-changed', theme),

  // Marca ativa (cor da janela de carregamento da próxima abertura)
  brandingChanged: (b) => ipcRenderer.send('branding-changed', b),

  // Idioma (para a janela de carregamento da próxima abertura)
  localeChanged: (lang) => ipcRenderer.send('locale-changed', lang),

  // Atualizações
  onUpdateAvailable:   (cb) => ipcRenderer.on('update:available',  (_e, info) => cb(info)),
  onDownloadProgress:  (cb) => ipcRenderer.on('update:progress',   (_e, pct)  => cb(pct)),
  onDownloadComplete:  (cb) => ipcRenderer.on('update:complete',   ()         => cb()),
  onDownloadError:     (cb) => ipcRenderer.on('update:error',      (_e, msg)  => cb(msg)),
  downloadUpdate:      ()   => ipcRenderer.invoke('updater:download'),
  installUpdate:       ()   => ipcRenderer.send('updater:install'),
});

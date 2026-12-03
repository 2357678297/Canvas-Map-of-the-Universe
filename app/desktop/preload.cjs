const { contextBridge, ipcRenderer } = require('electron')

function invoke(name, ...args) {
  return ipcRenderer.invoke('studio:' + name, ...args)
}

contextBridge.exposeInMainWorld('walangxDesktop', Object.freeze({
  getTerms: () => invoke('get-terms'),
  acceptTerms: () => invoke('accept-terms'),
  openWorkbench: () => invoke('open-workbench'),
  showTerms: () => invoke('show-terms'),
  openExternal: url => invoke('open-external', url),
  exit: () => invoke('exit'),
}))

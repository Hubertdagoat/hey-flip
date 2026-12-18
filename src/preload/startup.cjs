/** Startup window bridge. Saved key values never cross this bridge. */

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("flipStartup", {
  load() {
    return ipcRenderer.invoke("flip:startup-state");
  },
  save(payload) {
    return ipcRenderer.invoke("flip:startup-save", payload);
  },
  minimize() {
    return ipcRenderer.invoke("flip:startup-minimize");
  },
  quit() {
    return ipcRenderer.invoke("flip:startup-quit");
  },
  start(payload) {
    return ipcRenderer.invoke("flip:startup-start", payload);
  },
  testDiscordWebhook(url) {
    return ipcRenderer.invoke("flip:startup-test-discord", url);
  },
  monitors() {
    return ipcRenderer.invoke("flip:startup-get-monitors");
  },
  saveMonitors(payload) {
    return ipcRenderer.invoke("flip:startup-save-monitors", payload);
  },
  identifyMonitors(hiddenIds) {
    return ipcRenderer.invoke("flip:startup-identify-monitors", hiddenIds);
  },
  saveAudioDevice(payload) {
    return ipcRenderer.invoke("flip:startup-save-audio", payload);
  },
  openApiKeyPage(provider) {
    return ipcRenderer.invoke("flip:startup-open-api-keys", provider);
  },
});

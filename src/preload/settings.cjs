/** Settings window bridge. */

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("flipSettings", {
  load() {
    return ipcRenderer.invoke("flip:get-settings");
  },
  save(patch) {
    return ipcRenderer.invoke("flip:save-settings", patch);
  },
});

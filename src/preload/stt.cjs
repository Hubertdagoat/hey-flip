/**
 * The hidden speech window talks to the main process only through this
 * bridge. The page itself does not get Node.
 */

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("flipStt", {
  onCommand(callback) {
    ipcRenderer.on("flip:stt", (_event, payload) => callback(payload));
  },
  reply(payload) {
    ipcRenderer.send("flip:stt-reply", payload);
  },
});

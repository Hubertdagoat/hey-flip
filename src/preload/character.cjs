/**
 * The only Node access the character page gets. The page itself cannot
 * require Electron. It talks to the main process through window.flip.
 */

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("flip", {
  onState(callback) {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("flip:state", listener);
  },
  onMode(callback) {
    ipcRenderer.on("flip:mode", (_event, payload) => callback(payload));
  },
  singleClick() {
    return ipcRenderer.invoke("flip:single-click");
  },
  menuAction(action) {
    ipcRenderer.send("flip:menu", action);
  },
  frameEvent(payload) {
    ipcRenderer.send("flip:frame", payload || {});
  },
  setMousePassThrough(pass) {
    ipcRenderer.send("flip:mouse-passthrough", Boolean(pass));
  },
  setContentSize(width, height, spider) {
    ipcRenderer.send("flip:content-size", {
      width,
      height,
      spiderX: spider?.spiderX,
      spiderY: spider?.spiderY,
      nudgeX: spider?.nudgeX || 0,
    });
  },
  onContentFit(callback) {
    ipcRenderer.on("flip:content-fit", (_event, payload) => callback(payload));
  },
  dragStart() {
    ipcRenderer.send("flip:drag-start");
  },
  dragEnd() {
    return ipcRenderer.invoke("flip:drag-end");
  },
  dismiss() {
    ipcRenderer.send("flip:dismiss");
  },
  askStart(choice, followUp) {
    ipcRenderer.send("flip:ask-start", choice || "fast", Boolean(followUp));
  },
  copyAnswer(text) {
    return ipcRenderer.invoke("flip:copy-answer", text);
  },
  askStop() {
    ipcRenderer.send("flip:ask-stop");
  },
  stopSpeech() {
    ipcRenderer.send("flip:stop-speech");
  },
  onSpeech(callback) {
    ipcRenderer.on("flip:speech", (_event, payload) => callback(payload));
  },
  speechDrained(id) {
    ipcRenderer.send("flip:speech-drained", id);
  },
  audioOutput() {
    return ipcRenderer.invoke("flip:audio-output-get");
  },
  onAudioOutput(callback) {
    ipcRenderer.on("flip:audio-output", (_event, payload) => callback(payload));
  },
});

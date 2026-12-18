/** Mic page bridge. The page cannot use Node directly. */

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("flipRecorder", {
  onCommand(callback) {
    ipcRenderer.on("flip:recorder", (_event, payload) => callback(payload));
  },
  ready() {
    ipcRenderer.send("flip:recorder-ready");
  },
  fail(message) {
    ipcRenderer.send("flip:recorder-error", String(message));
  },
  log(message) {
    ipcRenderer.send("flip:recorder-log", String(message));
  },
  sendChunk(payload) {
    ipcRenderer.send("flip:audio-chunk", payload);
  },
  sendUtterance(payload) {
    ipcRenderer.send("flip:utterance", payload);
  },
  sendWake(payload) {
    ipcRenderer.send("flip:wake-clip", payload);
  },
  sendWakePeek(payload) {
    ipcRenderer.send("flip:wake-peek", payload);
  },
  sendDismiss(payload) {
    ipcRenderer.send("flip:dismiss-clip", payload);
  },
  sendOww(payload) {
    ipcRenderer.send("flip:oww-audio", payload);
  },
  echoCancel(on) {
    ipcRenderer.send("flip:echo-cancel", Boolean(on));
  },
  listenSilence(ms) {
    ipcRenderer.send("flip:listen-silence", Number(ms) || 0);
  },
  listenSpeech() {
    ipcRenderer.send("flip:listen-speech");
  },
  sendVideoChunk(bytes) {
    ipcRenderer.send("flip:video-chunk", bytes);
  },
  recordingStopped() {
    ipcRenderer.send("flip:recording-stopped");
  },
});

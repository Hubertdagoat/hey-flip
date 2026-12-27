/**
 * The icon by the clock: pause, recycle folder, settings, quit.
 * On Windows it sometimes sits behind the "^" overflow arrow.
 */

import path from "node:path";
import { Menu, Tray, nativeImage } from "electron";
import { ASSETS } from "./paths.js";
import { TRAY_VOICES } from "../logic/tts-router.js";
import { QWEN_MODELS, QWEN_SPEAKERS } from "../logic/settings.js";

export function createTray({ getState, onFlipPauseToggle, onPauseToggle, onWakeListen, onVoice, onQwenModel, onQwenSpeaker, onQaProvider, onStartWithWindows, onBringHere, onOpenRecycle, onOpenSettings, onQuit }) {
  const image = nativeImage.createFromPath(path.join(ASSETS, "tray.png"));
  const tray = new Tray(image.resize({ width: 32, height: 32 }));

  function refresh() {
    const state = getState();
    tray.setToolTip(state.tooltip);
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: state.statusLabel, enabled: false },
      { type: "separator" },
      {
        label: state.flipPaused ? "Resume Flip" : "Pause Flip",
        click: onFlipPauseToggle,
      },
      {
        label: state.manualPause ? "Resume background recording" : "Pause background recording",
        click: onPauseToggle,
      },
      {
        label: "Start with Windows",
        type: "checkbox",
        checked: state.startWithWindows !== false,
        click: (item) => onStartWithWindows(item.checked),
      },
      {
        label: "Listen for Hey Flip",
        type: "checkbox",
        checked: state.wakeListen !== false,
        click: (item) => onWakeListen(item.checked),
      },
      {
        label: "Answer with",
        submenu: [
          {
            label: "Grok",
            type: "radio",
            checked: state.qaProvider !== "claude",
            click: () => onQaProvider?.("grok"),
          },
          {
            label: "Claude",
            type: "radio",
            checked: state.qaProvider === "claude",
            click: () => onQaProvider?.("claude"),
          },
        ],
      },
      {
        label: "Voice",
        submenu: [
          ...TRAY_VOICES.map(([id, label]) => ({
            label: id === "serena" ? `Qwen (${state.qwenSpeaker || "Aiden"})` : label,
            type: "radio",
            checked: state.voice === id,
            click: () => onVoice(id),
          })),
          { type: "separator" },
          {
            label: "Qwen model",
            submenu: QWEN_MODELS.map((id) => ({
              label: id,
              type: "radio",
              checked: state.qwenModel === id,
              click: () => onQwenModel(id),
            })),
          },
          {
            label: "Qwen speaker",
            submenu: QWEN_SPEAKERS.map((id) => ({
              label: id,
              type: "radio",
              checked: (state.qwenSpeaker || "Aiden") === id,
              click: () => onQwenSpeaker(id),
            })),
          },
        ],
      },
      { label: "Bring Flip here", click: onBringHere },
      { label: "Open recycle folder", click: onOpenRecycle },
      { label: "Settings", click: onOpenSettings },
      { type: "separator" },
      { label: "Quit Flip", click: onQuit },
    ]));
  }

  refresh();
  return {
    refresh,
    destroy() {
      tray.destroy();
    },
  };
}

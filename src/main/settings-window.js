/** The startup window. Closing it does not quit Flip. */

import path from "node:path";
import { BrowserWindow } from "electron";
import { startupWindowOptions } from "../logic/startup-window.js";
import { ASSETS, ROOT } from "./paths.js";
import { harden } from "./util.js";

let window = null;

export function openSettingsWindow() {
  if (window && !window.isDestroyed()) {
    window.show();
    window.focus();
    return window;
  }

  window = new BrowserWindow({
    ...startupWindowOptions(),
    icon: path.join(ASSETS, "tray.png"),
    webPreferences: {
      preload: path.join(ROOT, "src/preload/startup.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  harden(window);
  window.setMenuBarVisibility(false);
  window.once("ready-to-show", () => window.show());
  window.on("closed", () => {
    window = null;
  });
  window.loadFile(path.join(ROOT, "src/renderer/startup/index.html"));
  return window;
}

export function hideSettingsWindow() {
  if (window && !window.isDestroyed()) window.hide();
}

export function minimizeSettingsWindow() {
  if (window && !window.isDestroyed()) window.minimize();
}

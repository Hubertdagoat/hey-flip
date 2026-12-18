/**
 * The always-on-top window that shows Flip.
 *
 * The window is one fixed size, big enough for the menu, the story web, and
 * the spider. State changes do not resize it. Transparent pixels pass clicks
 * through; the main process turns that off only while the pointer is on Flip.
 * A question screenshot leaves this window where it is.
 */

import path from "node:path";
import { BrowserWindow } from "electron";
import { ASSETS, ROOT } from "./paths.js";
import { harden } from "./util.js";
import { log } from "./log.js";
import { TOPMOST_LEVEL } from "../logic/topmost.js";
import { FLIP_PAGE } from "../logic/monitors.js";

/** The page never changes this. Parking and dragging move it. */
export const CHARACTER_SIZE = { width: FLIP_PAGE.width, height: FLIP_PAGE.height };

export function createCharacterWindow({ isQuitting }) {
  const win = new BrowserWindow({
    width: CHARACTER_SIZE.width,
    height: CHARACTER_SIZE.height,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    alwaysOnTop: true,
    hasShadow: false,
    roundedCorners: false,
    thickFrame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    closable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: true,
    title: "Flip",
    icon: path.join(ASSETS, "tray.png"),
    webPreferences: {
      preload: path.join(ROOT, "src/preload/character.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      // Sandbox is off so the page can stay a plain local file. Node is
      // still disabled. The page never loads a remote site.
      sandbox: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });

  harden(win);
  win.on("close", (event) => {
    if (!isQuitting()) event.preventDefault();
  });
  // "floating" stays above normal windows without the screen-saver band,
  // which can disturb the cursor. Never forward mouse events.
  win.setAlwaysOnTop(true, TOPMOST_LEVEL);
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
  win.setResizable(false);
  win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
  win.webContents.setZoomFactor(1);
  win.setMinimumSize(CHARACTER_SIZE.width, CHARACTER_SIZE.height);
  win.setMaximumSize(CHARACTER_SIZE.width, CHARACTER_SIZE.height);
  win.setAspectRatio(CHARACTER_SIZE.width / CHARACTER_SIZE.height);

  win.webContents.on("did-fail-load", (_event, code, description) => {
    log("error", `Character window failed to load (${code} ${description}).`);
  });

  const ready = new Promise((resolve) => {
    win.once("ready-to-show", resolve);
  });
  win.loadFile(path.join(ROOT, "src/renderer/character/index.html"));
  return { win, ready };
}

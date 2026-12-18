/**
 * Show each monitor's Flip number for a moment. A second click replaces
 * the windows that are already up.
 */

import path from "node:path";
import { BrowserWindow } from "electron";
import { ROOT } from "./paths.js";
import { harden } from "./util.js";
import { TOPMOST_LEVEL } from "../logic/topmost.js";
import { centerOnDisplay } from "../logic/monitor-choices.js";

export const IDENTIFY_MS = 2200;
const CARD = { width: 280, height: 220 };

let open = [];
let timer = null;

function closeIdentify() {
  if (timer) clearTimeout(timer);
  timer = null;
  for (const win of open) {
    if (!win.isDestroyed()) win.close();
  }
  open = [];
}

export function identifyMonitors(numbered) {
  closeIdentify();
  const html = path.join(ROOT, "src/renderer/identify/index.html");
  open = (numbered || []).map(({ number, display }) => {
    const box = centerOnDisplay(display.bounds, CARD.width, CARD.height);
    const win = new BrowserWindow({
      ...box,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      alwaysOnTop: true,
      focusable: false,
      hasShadow: false,
      resizable: false,
      movable: false,
      skipTaskbar: true,
      title: number == null ? "Hidden" : `Monitor ${number}`,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    harden(win);
    win.setIgnoreMouseEvents(true);
    win.setAlwaysOnTop(true, TOPMOST_LEVEL);
    const hidden = number == null;
    win.loadFile(html, { query: hidden ? { hidden: "1" } : { n: String(number) } });
    return win;
  });
  timer = setTimeout(closeIdentify, IDENTIFY_MS);
  return open.length;
}

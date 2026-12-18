/**
 * On launch, cover each monitor with a big number for about a second and
 * a half. The numbers match sortDisplays(): 1 is the primary screen,
 * then the others from left to right and top to bottom.
 * The windows ignore the mouse, so they don't eat your clicks.
 */

import path from "node:path";
import { BrowserWindow } from "electron";
import { ROOT } from "./paths.js";
import { harden } from "./util.js";
import { TOPMOST_LEVEL } from "../logic/topmost.js";

export function flashMonitors(numbered) {
  const html = path.join(ROOT, "src/renderer/flash/index.html");
  const windows = numbered.map(({ number, display }) => {
    const box = display.bounds;
    const win = new BrowserWindow({
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      alwaysOnTop: true,
      hasShadow: false,
      roundedCorners: false,
      thickFrame: false,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      fullscreenable: false,
      title: `Monitor ${number}`,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    harden(win);
    // Ignore clicks for the brief flash, but do not forward mouse moves.
    // forward:true is what makes a high-polling mouse stutter.
    win.setIgnoreMouseEvents(true);
    // Same band as Flip. Closing these must not be followed by leaving
    // Flip's flag off; the session puts it back when the flash ends.
    win.setAlwaysOnTop(true, TOPMOST_LEVEL);
    win.loadFile(html, { query: { n: String(number) } });
    return win;
  });

  return new Promise((resolve) => {
    setTimeout(() => {
      for (const win of windows) {
        if (!win.isDestroyed()) win.close();
      }
      resolve();
    }, 1700);
  });
}

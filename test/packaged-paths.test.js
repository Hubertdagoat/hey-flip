import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readFileSync } from "node:fs";
import {
  ensureParentDir,
  isPackagedApp,
  resolveAppPaths,
  unpackedPath,
} from "../src/logic/app-paths.js";
import { handleSecondInstance } from "../src/logic/second-instance.js";
import { DEFAULT_SETTINGS } from "../src/logic/settings.js";
import { createDefaultSettings } from "../src/main/settings-file.js";

const asarRoot = "C:/Program Files/Flip/resources/app.asar";

test("dev keeps settings and .env in the project, packaged copies stay writable", () => {
  const dev = resolveAppPaths({
    root: "/work/flip",
    env: {},
    defaultApp: true,
    execPath: "/work/flip/node_modules/electron/dist/electron",
  });
  assert.equal(dev.packaged, false);
  assert.equal(dev.SETTINGS_PATH, path.join("/work/flip", "settings.json"));
  assert.equal(dev.ENV_PATH, path.join("/work/flip", ".env"));
  assert.equal(unpackedPath(dev.SETTINGS_PATH), dev.SETTINGS_PATH);

  const local = path.join(os.tmpdir(), `flip-pack-${process.pid}`);
  const packed = resolveAppPaths({
    root: asarRoot,
    env: { LOCALAPPDATA: local },
    defaultApp: false,
    execPath: "C:/Program Files/Flip/Flip.exe",
  });
  assert.equal(packed.packaged, true);
  assert.equal(isPackagedApp({ root: "C:\\Program Files\\Flip\\resources\\app.asar" }), true);
  assert.equal(packed.CONFIG_DIR, path.join(local, "Flip"));
  assert.equal(packed.SETTINGS_PATH, path.join(local, "Flip", "settings.json"));
  assert.equal(packed.ENV_PATH, path.join(local, "Flip", ".env"));
  assert.equal(packed.DATA, path.join(local, "Flip", "data"));
  assert.equal(packed.SETTINGS_PATH.includes("app.asar"), false);
  assert.equal(packed.ENV_PATH.includes("app.asar"), false);
  const script = unpackedPath(`${asarRoot}/src/main/speak.ps1`);
  assert.match(script, /app\.asar\.unpacked[\\/]src[\\/]main[\\/]speak\.ps1/);
  assert.equal(unpackedPath(script), script);
  assert.equal(packed.ASSETS.includes("app.asar.unpacked"), true);

  const override = path.join(local, "custom");
  const forced = resolveAppPaths({
    root: "/work/flip",
    env: { FLIP_CONFIG_DIR: override },
    defaultApp: true,
  });
  assert.equal(forced.packaged, false);
  assert.equal(forced.SETTINGS_PATH, path.join(override, "settings.json"));
  assert.equal(forced.ENV_PATH, path.join(override, ".env"));

  ensureParentDir(forced.SETTINGS_PATH);
  assert.equal(fs.existsSync(override), true);
  assert.equal(fs.existsSync(forced.SETTINGS_PATH), false);
  fs.rmSync(local, { recursive: true, force: true });
});

test("a fresh Flip.exe with no settings.json boots from the defaults", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.dependencies.electron, undefined);
  assert.equal(pkg.devDependencies.electron, "45.7.0");
  assert.equal(pkg.type, "module");
  assert.equal(pkg.main, "src/main/index.js");
  assert.equal(pkg.build.asar, true);
  assert.equal(pkg.build.files.includes("settings.json"), false);
  assert.equal(pkg.build.files.includes("!settings.json"), true);
  assert.equal(pkg.build.files.includes("!.env"), true);
  assert.equal(pkg.build.files.includes("!data/**"), true);
  assert.equal(pkg.build.win.icon, "assets/flip.ico");
  assert.equal(pkg.build.win.executableName, "Flip");
  assert.equal(pkg.build.nsis.artifactName, "Flip-Setup-${version}.exe");
  for (const unpacked of ["src/main/speak.ps1", "assets/flip.ico", "assets/tray.png", "assets/wakeword/**"]) {
    assert.equal(pkg.build.asarUnpack.includes(unpacked), true, unpacked);
  }
  assert.equal(pkg.build.asarUnpack.some((item) => item.includes("settings.json")), false);
  assert.equal(fs.existsSync(new URL("../assets/flip.ico", import.meta.url)), true);

  const local = fs.mkdtempSync(path.join(os.tmpdir(), "flip-fresh-"));
  const packed = resolveAppPaths({
    root: asarRoot,
    env: { LOCALAPPDATA: local },
    defaultApp: false,
    execPath: "C:/Program Files/Flip/Flip.exe",
  });
  assert.equal(packed.packaged, true);
  assert.equal(packed.SETTINGS_PATH.includes("app.asar"), false);
  assert.equal(fs.existsSync(packed.SETTINGS_PATH), false);
  const settings = createDefaultSettings(packed.SETTINGS_PATH);
  assert.equal(settings.model, DEFAULT_SETTINGS.model);
  assert.equal(settings.logLevel, "info");
  assert.equal(settings.voiceSpeed, 1.2);
  assert.deepEqual(settings.hiddenMonitorIds, []);
  assert.equal(settings.audioInputDeviceId, "");
  assert.equal(settings.audioOutputDeviceId, "");
  assert.equal(settings.windowPosition, null);
  const onDisk = JSON.parse(fs.readFileSync(packed.SETTINGS_PATH, "utf8"));
  assert.equal(onDisk.logLevel, "info");
  assert.deepEqual(onDisk.hiddenMonitorIds, []);
  assert.equal(onDisk.windowPosition, null);
  assert.equal(onDisk.audioInputDeviceId, "");
  const index = readFileSync(new URL("../src/main/index.js", import.meta.url), "utf8");
  assert.match(index, /loadSettings\(\)/);
  fs.rmSync(local, { recursive: true, force: true });
});

test("a second Flip.exe click shows the spider and the control panel", () => {
  const calls = [];
  const result = handleSecondInstance({
    show() { calls.push("show"); },
    openSettings() { calls.push("settings"); },
  });
  assert.deepEqual(result, { shown: true, settings: true });
  assert.deepEqual(calls, ["show", "settings"]);
  assert.deepEqual(handleSecondInstance(null), { shown: false, settings: false });
  const index = readFileSync(new URL("../src/main/index.js", import.meta.url), "utf8");
  assert.match(index, /handleSecondInstance\(session\)/);
  const session = readFileSync(new URL("../src/main/app-session.js", import.meta.url), "utf8");
  assert.match(session, /openSettings\(\)/);
  assert.match(session, /plan\.stopCharacter/);
  assert.match(session, /setFlipPaused\(true\)/);
  assert.match(session, /setFlipPaused\(false\)/);
});

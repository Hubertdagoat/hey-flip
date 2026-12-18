import test from "node:test";
import assert from "node:assert/strict";
import { loginItemOptions, loginLaunchLooksRight, windowsRunCommand } from "../src/logic/login-item.js";

const execPath = "C:\\Users\\Joaquin\\flip\\node_modules\\electron\\dist\\electron.exe";
const appPath = "C:\\Users\\Joaquin\\flip";

test("the Windows login command starts unpackaged Electron in the project folder", () => {
  const options = loginItemOptions({ openAtLogin: true, execPath, appPath });
  assert.deepEqual(options, {
    openAtLogin: true,
    path: execPath,
    args: [appPath],
  });
  assert.equal(loginLaunchLooksRight(options), true);
  assert.equal(windowsRunCommand(options), `${execPath} ${appPath}`);
  assert.equal(loginLaunchLooksRight({ path: execPath, args: ["."] }), false);
  assert.equal(loginLaunchLooksRight({ path: execPath, args: [] }), false);
  const installed = loginItemOptions({
    openAtLogin: true,
    execPath: "C:\\Users\\Joaquin\\AppData\\Local\\Programs\\Flip\\Flip.exe",
    appPath,
    packaged: true,
  });
  assert.deepEqual(installed, {
    openAtLogin: true,
    path: "C:\\Users\\Joaquin\\AppData\\Local\\Programs\\Flip\\Flip.exe",
    args: [],
  });
  assert.equal(windowsRunCommand(installed), "C:\\Users\\Joaquin\\AppData\\Local\\Programs\\Flip\\Flip.exe");
});

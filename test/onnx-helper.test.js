import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { onnxHelperCwd } from "../src/logic/app-paths.js";

test("ONNX helper starts in a real folder, never inside app.asar", () => {
  assert.equal(
    onnxHelperCwd({
      appPath: "C:\\Users\\Example\\AppData\\Local\\Programs\\Flip\\resources\\app.asar",
      resourcesPath: "C:\\Users\\Example\\AppData\\Local\\Programs\\Flip\\resources",
    }),
    "C:\\Users\\Example\\AppData\\Local\\Programs\\Flip\\resources",
  );
  assert.equal(
    onnxHelperCwd({ appPath: "/opt/Flip/resources/app.asar", resourcesPath: "/opt/Flip/resources" }),
    "/opt/Flip/resources",
  );
  assert.equal(onnxHelperCwd({ appPath: "/opt/Flip/resources/app.asar" }), "/opt/Flip/resources");
  assert.equal(onnxHelperCwd({ appPath: "C:\\Users\\Example\\flip", resourcesPath: "x" }), "C:\\Users\\Example\\flip");
});

test("onnx-client uses the safe helper folder and pipes helper output to the log", () => {
  const src = fs.readFileSync(new URL("../src/main/onnx-client.js", import.meta.url), "utf8");
  assert.match(src, /cwd: onnxHelperCwd\(/);
  assert.doesNotMatch(src, /cwd: app\.getAppPath\(\)/);
  assert.match(src, /stdio: "pipe"/);
  assert.match(src, /ONNX process output:/);
});

test("a helper reset does not clear a WebGPU Whisper model", () => {
  const src = fs.readFileSync(new URL("../src/main/transcribe.js", import.meta.url), "utf8");
  const reset = src.slice(src.indexOf('message.type === "reset"'), src.indexOf('startsWith("kokoro")'));
  const guard = reset.indexOf('if (activeRuntime === "webgpu") return;');
  assert.ok(guard > 0, "reset should return early while Whisper runs on WebGPU");
  assert.ok(guard < reset.indexOf("active = null;"), "the guard must come before active is cleared");
  assert.ok(guard < reset.indexOf("readyPromise = new Promise"), "the guard must come before readyPromise is replaced");
  assert.match(src, /activeRuntime = "webgpu";\s*log\("info", `Loading speech model/);
});

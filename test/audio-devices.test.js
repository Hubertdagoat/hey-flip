import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mergeSettings } from "../src/logic/settings.js";
import { startupPublicState } from "../src/logic/env-file.js";
import { startupSettingsPatch } from "../src/logic/startup-window.js";
import {
  applySinkId,
  audioDeviceSavePatch,
  audioSettingsFromPayload,
  deviceCountLabel,
  deviceRowModel,
  isMissingDeviceError,
  menuAfterClick,
  micConstraints,
  normalizeAudioDevices,
  resolveAudioDevice,
} from "../src/logic/audio-devices.js";

const devices = [
  { kind: "audioinput", deviceId: "default", label: "Default - Microphone Array (Realtek)", groupId: "a" },
  { kind: "audioinput", deviceId: "communications", label: "Communications - Microphone Array (Realtek)", groupId: "a" },
  { kind: "audioinput", deviceId: "mic-realtek", label: "Microphone Array (Realtek)", groupId: "a" },
  { kind: "audioinput", deviceId: "mic-realtek", label: "Microphone Array (Realtek)", groupId: "a" },
  { kind: "audioinput", deviceId: "mic-headset", label: "Headset Microphone (Flip Buds)", groupId: "b" },
  { kind: "audioinput", deviceId: "mic-blank", label: "   ", groupId: "c" },
  { kind: "audiooutput", deviceId: "default", label: "Default - Speakers (Realtek)", groupId: "a" },
  { kind: "audiooutput", deviceId: "communications", label: "Communications - Speakers (Realtek)", groupId: "a" },
  { kind: "audiooutput", deviceId: "out-speakers", label: "Speakers (Realtek)", groupId: "a" },
  { kind: "audiooutput", deviceId: "out-headset", label: "Headphones (Flip Buds)", groupId: "b" },
  { kind: "videoinput", deviceId: "cam", label: "Camera", groupId: "d" },
];

test("device lists drop synthetic entries and keep System Default first", () => {
  const inputs = normalizeAudioDevices(devices, "audioinput");
  assert.deepEqual(inputs, [
    { deviceId: "", label: "System Default" },
    { deviceId: "mic-realtek", label: "Microphone Array (Realtek)" },
    { deviceId: "mic-headset", label: "Headset Microphone (Flip Buds)" },
  ]);
  const outputs = normalizeAudioDevices(devices, "audiooutput");
  assert.equal(outputs[0].label, "System Default");
  assert.deepEqual(outputs.slice(1).map((item) => item.deviceId), ["out-speakers", "out-headset"]);
  assert.equal(deviceCountLabel(inputs), "3 devices");
  assert.equal(deviceCountLabel(outputs.slice(0, 1)), "1 device");
});

test("a saved device matches by id, then by label, then falls back to System Default", () => {
  const byId = resolveAudioDevice(devices, { deviceId: "mic-headset", label: "old" }, "audioinput");
  assert.equal(byId.matchedBy, "id");
  assert.equal(byId.device.deviceId, "mic-headset");

  const rotated = resolveAudioDevice(devices, { deviceId: "mic-old-id", label: "Headset Microphone (Flip Buds)" }, "audioinput");
  assert.equal(rotated.matchedBy, "label");
  assert.equal(rotated.device.deviceId, "mic-headset");

  const gone = resolveAudioDevice(devices, { deviceId: "missing", label: "Unplugged Mic" }, "audioinput");
  assert.equal(gone.matchedBy, "default");
  assert.equal(gone.device.deviceId, "");

  const unset = resolveAudioDevice(devices, { deviceId: "", label: "" }, "audiooutput");
  assert.equal(unset.device.label, "System Default");
});

test("menu rows, clicks, and capture constraints follow the visible choice", () => {
  const inputs = normalizeAudioDevices(devices, "audioinput");
  const rows = deviceRowModel(inputs, "mic-headset", "input");
  assert.equal(rows[0].sub, "Follow Windows default");
  assert.equal(rows[0].selected, false);
  assert.equal(rows[2].sub, "Active input");
  assert.equal(rows[2].selected, true);
  assert.equal(rows[1].sub, "");
  const outputRows = deviceRowModel(normalizeAudioDevices(devices, "audiooutput"), "", "output");
  assert.equal(outputRows[0].sub, "Active output");
  assert.equal(outputRows[1].sub, "");

  assert.equal(menuAfterClick(null, "input"), "input");
  assert.equal(menuAfterClick("input", "input"), null);
  assert.equal(menuAfterClick("input", "output"), "output");
  assert.equal(menuAfterClick("output", "outside"), null);
  assert.equal(menuAfterClick("output", "escape"), null);

  assert.deepEqual(micConstraints(""), {
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: false,
  });
  assert.deepEqual(micConstraints("mic-headset").audio.deviceId, { exact: "mic-headset" });
  assert.equal(isMissingDeviceError({ name: "OverconstrainedError" }), true);
  assert.equal(isMissingDeviceError({ name: "NotFoundError" }), true);
  assert.equal(isMissingDeviceError({ name: "NotAllowedError" }), false);
});

test("audio choices persist in settings and survive Save", () => {
  const fresh = mergeSettings({}).settings;
  assert.equal(fresh.audioInputDeviceId, "");
  assert.equal(fresh.audioOutputDeviceLabel, "");

  const saved = mergeSettings({
    logLevel: "debug",
    audioInputDeviceId: "mic-headset",
    audioInputDeviceLabel: "Headset Microphone (Flip Buds)",
    audioOutputDeviceId: "out-headset",
    audioOutputDeviceLabel: "Headphones (Flip Buds)",
    tts: { elevenlabs: { playbackRate: 1 } },
  }).settings;
  assert.equal(saved.audioInputDeviceId, "mic-headset");
  assert.equal(saved.audioOutputDeviceLabel, "Headphones (Flip Buds)");
  assert.equal(saved.tts.elevenlabs.playbackRate, 1);

  const cleared = mergeSettings({ audioInputDeviceId: "", audioInputDeviceLabel: "Headset Microphone (Flip Buds)" }).settings;
  assert.equal(cleared.audioInputDeviceId, "");
  assert.equal(cleared.audioInputDeviceLabel, "");

  const state = startupPublicState(saved, "");
  assert.equal(state.audioInputDeviceId, "mic-headset");
  assert.equal(state.audioOutputDeviceId, "out-headset");

  const immediate = audioDeviceSavePatch({ kind: "input", deviceId: "mic-realtek", label: "Microphone Array (Realtek)" });
  assert.deepEqual(immediate.patch, {
    audioInputDeviceId: "mic-realtek",
    audioInputDeviceLabel: "Microphone Array (Realtek)",
  });
  const clearedNow = audioDeviceSavePatch({ kind: "output", deviceId: "", label: "System Default" });
  assert.deepEqual(clearedNow.patch, { audioOutputDeviceId: "", audioOutputDeviceLabel: "" });

  const plain = startupSettingsPatch({ startWithWindows: true, voiceSpeed: 1.2 });
  assert.deepEqual(Object.keys(plain.patch).sort(), ["startWithWindows", "voiceSpeed"]);
  const withAudio = startupSettingsPatch({
    startWithWindows: true,
    voiceSpeed: 1.2,
    audioInput: { deviceId: "mic-headset", label: "Headset Microphone (Flip Buds)" },
    audioOutput: { deviceId: "", label: "System Default" },
  });
  assert.equal(withAudio.patch.audioInputDeviceId, "mic-headset");
  assert.equal(withAudio.patch.audioOutputDeviceId, "");
  assert.equal(withAudio.patch.audioOutputDeviceLabel, "");
  const next = mergeSettings({ ...saved, ...withAudio.patch }).settings;
  assert.equal(next.tts.elevenlabs.playbackRate, 1);
  assert.equal(next.audioInputDeviceLabel, "Headset Microphone (Flip Buds)");
  assert.equal(next.logLevel, "debug");
  assert.deepEqual(audioSettingsFromPayload({}), {});
});

test("setSinkId falls back to the default output when the device is gone", async () => {
  const calls = [];
  const ok = await applySinkId({
    setSinkId: async (id) => { calls.push(id); },
  }, "out-headset");
  assert.deepEqual(ok, { ok: true, fallback: false, deviceId: "out-headset" });
  const missing = await applySinkId({
    async setSinkId(id) {
      calls.push(id);
      if (id) throw new Error("not found");
    },
  }, "gone");
  assert.equal(missing.fallback, true);
  assert.equal(missing.deviceId, "");
  assert.deepEqual(calls, ["out-headset", "gone", ""]);
  const unsupported = await applySinkId({}, "out-headset");
  assert.equal(unsupported.fallback, true);
  assert.equal(unsupported.deviceId, "");
});

test("the startup panel has the mic and headset pickers from the mockup", () => {
  const html = readFileSync(new URL("../src/renderer/startup/index.html", import.meta.url), "utf8");
  const css = readFileSync(new URL("../src/renderer/startup/startup.css", import.meta.url), "utf8");
  const startup = readFileSync(new URL("../src/renderer/startup/startup.js", import.meta.url), "utf8");
  const hero = html.slice(html.indexOf('class="hero"'), html.indexOf("</header>"));
  assert.match(hero, /class="mic-picker"/);
  const micAt = hero.indexOf('id="mic-input-btn"');
  const headsetAt = hero.indexOf('id="mic-output-btn"');
  assert.ok(micAt > 0 && headsetAt > micAt);
  assert.match(hero, /<rect x="9" y="2\.5" width="6" height="11\.5" rx="3"/);
  assert.match(hero, /<path d="M4 14v-2\.2a8 8 0 0 1 16 0V14"/);
  assert.match(hero, /<path d="M6 9\.5l6 6 6-6"/);
  assert.match(hero, /class="mic-menu"/);
  assert.match(hero, /class="mic-refresh"/);
  assert.match(hero, /M20 12a8 8 0 1 1-2\.34-5\.66/);
  assert.match(css, /\.hero \{[\s\S]*position: relative;/);
  assert.match(css, /\.mic-picker \{[\s\S]*right: 0;[\s\S]*top: 50%;[\s\S]*transform: translateY\(-50%\);[\s\S]*z-index: 20;[\s\S]*gap: 11px;/);
  assert.match(css, /\.mic-btn \{[\s\S]*width: 80px;[\s\S]*height: 52px;[\s\S]*border-radius: 18px;[\s\S]*#ff8a3d 0%, #E8641E 58%, #d4550f 100%/);
  assert.match(css, /\.mic-btn \.mic-ico \{ width: 26px; height: 26px;/);
  assert.match(css, /\.mic-btn \.headset-ico \{ width: 27px; height: 27px; \}/);
  assert.match(css, /\.mic-btn\.open \.chev \{ transform: rotate\(180deg\); \}/);
  assert.match(css, /\.mic-menu \{[\s\S]*right: 0;[\s\S]*top: calc\(100% \+ 10px\);[\s\S]*width: 318px;[\s\S]*border-radius: 20px;/);
  assert.match(css, /\.mic-menu\.for-output::before \{ right: 33px; \}/);
  assert.match(css, /\.mic-menu\.for-input::before \{ right: 124px; \}/);
  assert.match(css, /\.mic-list \{[\s\S]*max-height: 280px;[\s\S]*overflow-y: auto;/);
  assert.match(css, /\.mic-row \{[\s\S]*min-height: 46px;[\s\S]*padding: 6px 10px 6px 8px;[\s\S]*border-radius: 13px;[\s\S]*gap: 11px;/);
  assert.match(css, /\.mic-row\.selected \{[\s\S]*rgba\(232, 100, 30, 0\.30\), rgba\(232, 100, 30, 0\.16\)/);
  assert.match(css, /\.mic-row\.selected \.row-sub \{ color: #ffb27a; \}/);
  assert.match(css, /\.check \{ width: 18px; height: 18px; color: #ff9a52;/);
  assert.match(startup, /menuAfterClick/);
  assert.match(startup, /saveAudioDevice/);
  assert.match(startup, /devicechange/);
  assert.match(startup, /Escape/);
  assert.match(startup, /M5 12\.5l4\.5 4\.5L19 7\.5/);

  const recorder = readFileSync(new URL("../src/renderer/recorder/recorder.js", import.meta.url), "utf8");
  const speech = readFileSync(new URL("../src/renderer/character/speech.js", import.meta.url), "utf8");
  const main = readFileSync(new URL("../src/main/app-session.js", import.meta.url), "utf8");
  const sapi = readFileSync(new URL("../src/main/speak.ps1", import.meta.url), "utf8");
  assert.match(recorder, /micConstraints\(wanted\)/);
  assert.match(recorder, /isMissingDeviceError/);
  assert.match(recorder, /type === "mic-device"/);
  assert.match(speech, /applySinkId/);
  assert.match(main, /flip:startup-save-audio/);
  assert.match(main, /type: "mic-device"/);
  assert.match(main, /flip:audio-output/);
  assert.match(sapi, /Windows default output/);
});

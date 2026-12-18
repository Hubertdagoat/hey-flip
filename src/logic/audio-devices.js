/**
 * Which microphone and which speaker Flip uses.
 * An empty device id means the Windows default.
 * Chromium also reports synthetic "default" and "communications" entries.
 * Those are not real devices, so the list shows one System Default row
 * and then each physical or virtual device.
 */

const SYNTHETIC_IDS = new Set(["default", "communications"]);

export function cleanDeviceLabel(label) {
  return String(label || "")
    .replace(/^(default|communications)\s+-\s+/i, "")
    .trim();
}

export function normalizeAudioDevices(devices, kind) {
  const wanted = kind === "audiooutput" ? "audiooutput" : "audioinput";
  const seen = new Set();
  const real = [];
  for (const item of devices || []) {
    if (item?.kind && item.kind !== wanted) continue;
    const deviceId = String(item?.deviceId || "").trim();
    if (!deviceId || SYNTHETIC_IDS.has(deviceId.toLowerCase())) continue;
    if (seen.has(deviceId)) continue;
    const label = cleanDeviceLabel(item?.label);
    if (!label || SYNTHETIC_IDS.has(label.toLowerCase())) continue;
    seen.add(deviceId);
    real.push({ deviceId, label });
  }
  return [{ deviceId: "", label: "System Default" }, ...real];
}

/**
 * Match a saved choice. deviceId wins. If Windows handed the device a new
 * id, the exact label still finds it. A missing device becomes System Default.
 */
export function resolveAudioDevice(devices, saved, kind) {
  const list = normalizeAudioDevices(devices, kind);
  const deviceId = String(saved?.deviceId || "").trim();
  const label = String(saved?.label || "").trim();
  const fallback = list[0];
  if (!deviceId && !label) return { device: fallback, matchedBy: "default" };
  const byId = deviceId ? list.find((item) => item.deviceId === deviceId) : null;
  if (byId) return { device: byId, matchedBy: "id" };
  if (label && label !== "System Default") {
    const byLabel = list.find((item) => item.deviceId && item.label === label);
    if (byLabel) return { device: byLabel, matchedBy: "label" };
  }
  return { device: fallback, matchedBy: "default" };
}

export function deviceCountLabel(devices) {
  const count = Array.isArray(devices) ? devices.length : 0;
  return `${count} ${count === 1 ? "device" : "devices"}`;
}

export function deviceRowModel(devices, selectedId, kind) {
  const active = kind === "output" ? "Active output" : "Active input";
  const selected = String(selectedId || "");
  return (devices || []).map((device) => {
    const on = String(device.deviceId || "") === selected;
    let sub = "";
    if (!device.deviceId) sub = on ? active : "Follow Windows default";
    else if (on) sub = active;
    return {
      deviceId: device.deviceId || "",
      label: device.label || "",
      selected: on,
      sub,
    };
  });
}

/** Which menu is open after a click. The other button switches straight across. */
export function menuAfterClick(open, target) {
  if (target === "outside" || target === "escape") return null;
  if (target !== "input" && target !== "output") return open || null;
  return open === target ? null : target;
}

export function audioDeviceSavePatch(payload = {}) {
  const kind = payload.kind === "output" ? "output" : payload.kind === "input" ? "input" : "";
  if (!kind) return { ok: false, error: "Pick a microphone or an output." };
  const deviceId = typeof payload.deviceId === "string" ? payload.deviceId.trim() : "";
  const label = deviceId && typeof payload.label === "string" ? payload.label.trim() : "";
  if (kind === "input") {
    return { ok: true, patch: { audioInputDeviceId: deviceId, audioInputDeviceLabel: label } };
  }
  return { ok: true, patch: { audioOutputDeviceId: deviceId, audioOutputDeviceLabel: label } };
}

/** Fields the main Save / Start button should keep. Omitted choices are left alone. */
export function audioSettingsFromPayload(payload = {}) {
  const read = (choice) => {
    if (!choice || typeof choice !== "object") return null;
    const deviceId = typeof choice.deviceId === "string" ? choice.deviceId.trim() : "";
    const label = deviceId && typeof choice.label === "string" ? choice.label.trim() : "";
    return { deviceId, label };
  };
  const patch = {};
  const input = read(payload.audioInput);
  const output = read(payload.audioOutput);
  if (input) {
    patch.audioInputDeviceId = input.deviceId;
    patch.audioInputDeviceLabel = input.label;
  }
  if (output) {
    patch.audioOutputDeviceId = output.deviceId;
    patch.audioOutputDeviceLabel = output.label;
  }
  return patch;
}

export function micConstraints(deviceId) {
  const audio = {
    channelCount: 1,
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
  const id = String(deviceId || "").trim();
  if (id) audio.deviceId = { exact: id };
  return { audio, video: false };
}

export function isMissingDeviceError(error) {
  const name = String(error?.name || "");
  return name === "OverconstrainedError" || name === "NotFoundError";
}

/** Point playback at a device. A failure, or no setSinkId, goes back to the default output. */
export async function applySinkId(target, deviceId) {
  const id = String(deviceId || "").trim();
  if (!target || typeof target.setSinkId !== "function") {
    return { ok: !id, fallback: Boolean(id), deviceId: "" };
  }
  try {
    await target.setSinkId(id);
    return { ok: true, fallback: false, deviceId: id };
  } catch {
    try {
      await target.setSinkId("");
    } catch {
      // The default output is already in use.
    }
    return { ok: false, fallback: true, deviceId: "" };
  }
}

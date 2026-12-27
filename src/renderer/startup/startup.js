/** Startup panel. Saved secrets are never filled in. */

import { layoutMonitors, numberDisplays, toggleMonitorVisibility } from "../../logic/monitor-choices.js";
import { keyFieldView } from "../../logic/startup-window.js";
import {
  DEFAULT_CLAUDE_MODEL,
  DEFAULT_GROK_MODEL,
  resolveClaudeModel,
  resolveGrokModel,
  resolveQaProvider,
  toggleQaProvider,
} from "../../logic/qa-provider.js";
import {
  deviceCountLabel,
  deviceRowModel,
  menuAfterClick,
  normalizeAudioDevices,
  resolveAudioDevice,
} from "../../logic/audio-devices.js";

const SPEEDS = [0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5];
const home = document.getElementById("home");
const commands = document.getElementById("commands");
const monitorsView = document.getElementById("monitors");
const login = document.getElementById("login");
const speedButton = document.getElementById("speed");
const claudeSwitch = document.getElementById("api-claude");
const grokSwitch = document.getElementById("api-grok");
const claudeModelWrap = document.getElementById("claude-model-wrap");
const grokModelWrap = document.getElementById("grok-model-wrap");
const claudeModelSelect = document.getElementById("claude-model");
const grokModelSelect = document.getElementById("grok-model");
const note = document.getElementById("local-note");
const saveButton = document.getElementById("save");
const minimizeButton = document.getElementById("minimize");

let speed = 1.2;
let qaProvider = "none";
let claudeModel = DEFAULT_CLAUDE_MODEL;
let grokModel = DEFAULT_GROK_MODEL;

function formatSpeed(value) {
  return `${Number(value).toFixed(1)}×`;
}

function showNote(text, saved) {
  note.textContent = text;
  note.classList.toggle("saved", Boolean(saved));
}

function payload() {
  const keys = {};
  for (const input of document.querySelectorAll("input[data-key]")) {
    keys[input.dataset.key] = { value: input.value, clear: false };
  }
  return {
    keys,
    startWithWindows: login.getAttribute("aria-checked") === "true",
    voiceSpeed: speed,
    qaProvider,
    claudeModel,
    grokModel,
    audioInput: choiceForSave(inputChoice, inputSaved),
    audioOutput: choiceForSave(outputChoice, outputSaved),
  };
}

function showSpiderToggle(state) {
  const hidden = Boolean(state?.characterMinimized);
  minimizeButton.textContent = "Minimize / Unminimize";
  minimizeButton.setAttribute("aria-pressed", hidden ? "true" : "false");
  minimizeButton.title = hidden ? "Show Flip" : "Hide Flip";
}

function applyState(state) {
  login.setAttribute("aria-checked", state.startWithWindows === false ? "false" : "true");
  speed = SPEEDS.find((item) => Math.abs(item - Number(state.voiceSpeed)) < 0.001) ?? 1.2;
  speedButton.textContent = formatSpeed(speed);
  qaProvider = resolveQaProvider(state);
  claudeModel = resolveClaudeModel(state);
  grokModel = resolveGrokModel(state);
  renderApiSelection();
  const fields = keyFieldView(state);
  for (const input of document.querySelectorAll("input[data-key]")) {
    const view = fields[input.dataset.key];
    if (!view) continue;
    input.value = view.value;
    input.placeholder = view.placeholder;
  }
  showSpiderToggle(state);
  inputSaved = {
    deviceId: state.audioInputDeviceId || "",
    label: state.audioInputDeviceLabel || "",
  };
  outputSaved = {
    deviceId: state.audioOutputDeviceId || "",
    label: state.audioOutputDeviceLabel || "",
  };
  syncAudioChoices();
  renderAudioMenu();
}

login.addEventListener("click", () => {
  const on = login.getAttribute("aria-checked") !== "true";
  login.setAttribute("aria-checked", on ? "true" : "false");
});

speedButton.addEventListener("click", () => {
  const index = SPEEDS.findIndex((item) => Math.abs(item - speed) < 0.001);
  speed = SPEEDS[(index + 1) % SPEEDS.length];
  speedButton.textContent = formatSpeed(speed);
});

function renderApiSelection() {
  claudeSwitch.setAttribute("aria-checked", qaProvider === "claude" ? "true" : "false");
  grokSwitch.setAttribute("aria-checked", qaProvider === "grok" ? "true" : "false");
  claudeModelWrap.hidden = qaProvider !== "claude";
  grokModelWrap.hidden = qaProvider !== "grok";
  claudeModelSelect.value = claudeModel;
  grokModelSelect.value = grokModel;
}

claudeSwitch.addEventListener("click", () => {
  qaProvider = toggleQaProvider(qaProvider, "claude");
  renderApiSelection();
});

grokSwitch.addEventListener("click", () => {
  qaProvider = toggleQaProvider(qaProvider, "grok");
  renderApiSelection();
});

claudeModelSelect.addEventListener("change", () => {
  claudeModel = resolveClaudeModel({ claudeModel: claudeModelSelect.value });
});

grokModelSelect.addEventListener("change", () => {
  grokModel = resolveGrokModel({ grok: { model: grokModelSelect.value } });
});

let monitorList = [];

function showHome() {
  commands.hidden = true;
  monitorsView.hidden = true;
  home.hidden = false;
}

function renderMonitors() {
  const stage = document.getElementById("monitor-stage");
  const width = stage.clientWidth || 1020;
  const height = stage.clientHeight || 340;
  const boxes = layoutMonitors(monitorList, { width, height, pad: 28, minCard: 92 });
  stage.replaceChildren();
  monitorList.forEach((monitor, index) => {
    const box = boxes[index];
    const card = document.createElement("button");
    card.type = "button";
    card.className = `screen-card${monitor.visible ? "" : " hidden-screen"}`;
    card.style.left = `${box.x}px`;
    card.style.top = `${box.y}px`;
    card.style.width = `${box.width}px`;
    card.style.height = `${box.height}px`;
    card.innerHTML = `
      ${monitor.isPrimary ? '<span class="screen-tag">PRIMARY</span>' : ""}
      <span class="screen-status"><span class="dot"></span>${monitor.visible ? "Visible" : "Hidden"}</span>
      <span class="screen-number">${monitor.number == null ? "—" : monitor.number}</span>
      <span class="screen-res">${monitor.width} × ${monitor.height}</span>
      <span class="stand"></span>
    `;
    card.addEventListener("click", () => {
      const next = toggleMonitorVisibility(monitorList, monitorList.filter((item) => !item.visible).map((item) => item.id), monitor.id);
      if (next.blocked) {
        showNote("Keep at least one monitor visible.", false);
        return;
      }
      const spoken = numberDisplays(monitorList.map((item) => ({
        display: { id: item.id, primary: item.isPrimary, bounds: item.bounds },
      })), next.hiddenIds);
      monitorList = monitorList.map((item) => {
        const hit = spoken.find((row) => String(row.display.id) === String(item.id));
        return { ...item, number: hit?.number ?? null, visible: Boolean(hit?.visible) };
      });
      renderMonitors();
    });
    stage.append(card);
  });
  const visible = monitorList.filter((item) => item.visible).length;
  document.getElementById("monitor-hint").innerHTML = `<strong>${visible} of ${monitorList.length}</strong> monitors visible to Flip · Dimmed monitors are completely ignored`;
}

async function openMonitors() {
  home.hidden = true;
  commands.hidden = true;
  monitorsView.hidden = false;
  try {
    monitorList = await window.flipStartup.monitors();
    renderMonitors();
  } catch (error) {
    showNote(error.message || "Could not list monitors.", false);
  }
}

document.getElementById("open-commands").addEventListener("click", () => {
  home.hidden = true;
  monitorsView.hidden = true;
  commands.hidden = false;
});

document.getElementById("back").addEventListener("click", showHome);
document.getElementById("open-monitors").addEventListener("click", () => {
  openMonitors();
});
document.getElementById("monitors-back").addEventListener("click", showHome);
document.getElementById("identify-monitors").addEventListener("click", () => {
  const hiddenIds = monitorList.filter((item) => !item.visible).map((item) => item.id);
  window.flipStartup.identifyMonitors(hiddenIds).catch((error) => {
    showNote(error.message || "Could not identify screens.", false);
  });
});
document.getElementById("save-monitors").addEventListener("click", async () => {
  const button = document.getElementById("save-monitors");
  button.disabled = true;
  try {
    const result = await window.flipStartup.saveMonitors({ monitors: monitorList });
    if (!result?.ok) {
      showNote(result?.error || "Could not save monitors.", false);
      return;
    }
    monitorList = result.monitors || monitorList;
    renderMonitors();
    showNote("Saved!", true);
  } catch (error) {
    showNote(error.message || "Could not save monitors.", false);
  } finally {
    button.disabled = false;
  }
});

async function save() {
  saveButton.disabled = true;
  showNote("Saving…", false);
  try {
    const result = await window.flipStartup.save(payload());
    if (!result?.ok) {
      showNote(result?.errors?.[0] || "Could not save.", false);
      return null;
    }
    applyState(result);
    showNote("Saved!", true);
    return result;
  } catch (error) {
    showNote(error.message || "Could not save.", false);
    return null;
  } finally {
    saveButton.disabled = false;
  }
}

saveButton.addEventListener("click", () => {
  save();
});

minimizeButton.addEventListener("click", async () => {
  try {
    const result = await window.flipStartup.minimize();
    if (result) showSpiderToggle(result);
  } catch (error) {
    showNote(error.message || "Could not hide Flip.", false);
  }
});

document.getElementById("close-app").addEventListener("click", async () => {
  try {
    const result = await window.flipStartup.quit();
    if (result) showSpiderToggle(result);
  } catch (error) {
    showNote(error.message || "Could not stop Flip.", false);
  }
});

for (const button of document.querySelectorAll(".api-link-btn")) {
  button.addEventListener("click", () => {
    window.flipStartup.openApiKeyPage(button.dataset.provider).then((result) => {
      if (result && result.ok === false) showNote(result.error || "Could not open that page.", false);
    }).catch((error) => {
      showNote(error.message || "Could not open that page.", false);
    });
  });
}

const testDiscord = document.getElementById("test-discord");
testDiscord.addEventListener("click", async () => {
  const input = document.querySelector('input[data-key="discord"]');
  const typed = String(input?.value || "");
  testDiscord.disabled = true;
  testDiscord.textContent = "Testing…";
  try {
    const result = await window.flipStartup.testDiscordWebhook(typed.trim() ? typed : "");
    if (result?.ok) showNote(result.message || "Discord test sent!", true);
    else showNote(result?.error || "Could not reach Discord.", false);
  } catch (error) {
    showNote(error.message || "Could not reach Discord.", false);
  } finally {
    testDiscord.disabled = false;
    testDiscord.textContent = "Test";
  }
});

document.getElementById("start").addEventListener("click", async () => {
  saveButton.disabled = true;
  try {
    const result = await window.flipStartup.start(payload());
    if (!result?.ok) showNote(result?.errors?.[0] || "Could not save.", false);
    else {
      applyState(result);
      showNote("Saved!", true);
    }
  } catch (error) {
    showNote(error.message || "Could not save.", false);
  } finally {
    saveButton.disabled = false;
  }
});

const MIC_ICON = `<svg class="mic-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="2.5" width="6" height="11.5" rx="3" fill="currentColor"/><path d="M5.5 11.2a6.5 6.5 0 0 0 13 0" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/><path d="M12 17.8v3.2M8.8 21h6.4" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/></svg>`;
const HEADSET_ICON = `<svg class="mic-ico headset-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 14v-2.2a8 8 0 0 1 16 0V14" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/><rect x="2.6" y="12.4" width="4.6" height="7.4" rx="2.2" fill="currentColor"/><rect x="16.8" y="12.4" width="4.6" height="7.4" rx="2.2" fill="currentColor"/><path d="M19.1 19.6c0 1.9-1.9 2.6-4.3 2.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><rect x="11.4" y="21" width="3.6" height="2.3" rx="1.15" fill="currentColor"/></svg>`;
const CHECK_ICON = `<svg class="check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const micPicker = document.getElementById("mic-picker");
const micInputBtn = document.getElementById("mic-input-btn");
const micOutputBtn = document.getElementById("mic-output-btn");
const micMenu = document.getElementById("mic-menu");
const micTitle = document.getElementById("mic-title");
const micCount = document.getElementById("mic-count");
const micList = document.getElementById("mic-list");

let openAudioMenu = null;
let inputDevices = normalizeAudioDevices([], "audioinput");
let outputDevices = normalizeAudioDevices([], "audiooutput");
let inputSaved = { deviceId: "", label: "" };
let outputSaved = { deviceId: "", label: "" };
let inputChoice = inputDevices[0];
let outputChoice = outputDevices[0];
let devicesReady = false;
let labelsAsked = false;
let refreshToken = 0;

function choiceForSave(choice, saved) {
  if (!devicesReady) {
    return { deviceId: saved.deviceId || "", label: saved.deviceId ? (saved.label || "") : "" };
  }
  const deviceId = choice?.deviceId || "";
  return { deviceId, label: deviceId ? (choice.label || "") : "" };
}

function syncAudioChoices() {
  inputChoice = resolveAudioDevice(inputDevices, inputSaved, "audioinput").device;
  outputChoice = resolveAudioDevice(outputDevices, outputSaved, "audiooutput").device;
}

function renderAudioMenu() {
  const inputOpen = openAudioMenu === "input";
  const outputOpen = openAudioMenu === "output";
  micInputBtn.classList.toggle("open", inputOpen);
  micOutputBtn.classList.toggle("open", outputOpen);
  micInputBtn.setAttribute("aria-expanded", inputOpen ? "true" : "false");
  micOutputBtn.setAttribute("aria-expanded", outputOpen ? "true" : "false");
  micMenu.hidden = !openAudioMenu;
  micMenu.classList.toggle("for-input", inputOpen);
  micMenu.classList.toggle("for-output", outputOpen);
  if (!openAudioMenu) return;
  const kind = inputOpen ? "input" : "output";
  const devices = inputOpen ? inputDevices : outputDevices;
  const selected = inputOpen ? inputChoice.deviceId : outputChoice.deviceId;
  micTitle.textContent = inputOpen ? "Microphone" : "Audio Output";
  micCount.textContent = deviceCountLabel(devices);
  micList.replaceChildren();
  const icon = inputOpen ? MIC_ICON : HEADSET_ICON;
  for (const row of deviceRowModel(devices, selected, kind)) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `mic-row${row.selected ? " selected" : ""}`;
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", row.selected ? "true" : "false");
    const tile = document.createElement("span");
    tile.className = "row-icon";
    tile.innerHTML = icon;
    const text = document.createElement("span");
    text.className = "row-text";
    const name = document.createElement("span");
    name.className = "row-name";
    name.textContent = row.label;
    text.append(name);
    if (row.sub) {
      const sub = document.createElement("span");
      sub.className = "row-sub";
      sub.textContent = row.sub;
      text.append(sub);
    }
    button.append(tile, text);
    if (row.selected) {
      const mark = document.createElement("span");
      mark.innerHTML = CHECK_ICON;
      button.append(mark.firstChild);
    }
    button.addEventListener("click", () => {
      chooseAudioDevice(kind, row);
    });
    micList.append(button);
  }
}

function setAudioMenu(next) {
  openAudioMenu = next;
  renderAudioMenu();
  if (openAudioMenu) refreshAudioDevices();
}

async function refreshAudioDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  const token = ++refreshToken;
  let found = [];
  try {
    if (!labelsAsked && navigator.mediaDevices.getUserMedia) {
      labelsAsked = true;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        for (const track of stream.getTracks()) track.stop();
      } catch {
        // Labels stay blank until the microphone is allowed. System Default still works.
      }
    }
    if (token !== refreshToken) return;
    found = await navigator.mediaDevices.enumerateDevices();
  } catch {
    return;
  }
  if (token !== refreshToken) return;
  inputDevices = normalizeAudioDevices(found, "audioinput");
  outputDevices = normalizeAudioDevices(found, "audiooutput");
  devicesReady = true;
  const input = resolveAudioDevice(found, inputSaved, "audioinput");
  const output = resolveAudioDevice(found, outputSaved, "audiooutput");
  inputChoice = input.device;
  outputChoice = output.device;
  if (input.matchedBy === "label") inputSaved = { deviceId: input.device.deviceId, label: input.device.label };
  if (output.matchedBy === "label") outputSaved = { deviceId: output.device.deviceId, label: output.device.label };
  renderAudioMenu();
}

async function chooseAudioDevice(kind, row) {
  const saved = { deviceId: row.deviceId, label: row.deviceId ? row.label : "" };
  if (kind === "input") {
    inputSaved = saved;
    inputChoice = row.deviceId ? row : inputDevices[0];
  } else {
    outputSaved = saved;
    outputChoice = row.deviceId ? row : outputDevices[0];
  }
  setAudioMenu(null);
  try {
    const result = await window.flipStartup.saveAudioDevice({ kind, deviceId: saved.deviceId, label: saved.label });
    if (!result?.ok) {
      showNote(result?.error || "Could not save that device.", false);
      return;
    }
    inputSaved = { deviceId: result.audioInputDeviceId || "", label: result.audioInputDeviceLabel || "" };
    outputSaved = { deviceId: result.audioOutputDeviceId || "", label: result.audioOutputDeviceLabel || "" };
    syncAudioChoices();
  } catch (error) {
    showNote(error.message || "Could not save that device.", false);
  }
}

micInputBtn.addEventListener("click", () => {
  setAudioMenu(menuAfterClick(openAudioMenu, "input"));
});
micOutputBtn.addEventListener("click", () => {
  setAudioMenu(menuAfterClick(openAudioMenu, "output"));
});
document.getElementById("mic-refresh").addEventListener("click", () => {
  refreshAudioDevices();
});
document.addEventListener("click", (event) => {
  if (!openAudioMenu || micPicker.contains(event.target)) return;
  setAudioMenu(menuAfterClick(openAudioMenu, "outside"));
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !openAudioMenu) return;
  setAudioMenu(menuAfterClick(openAudioMenu, "escape"));
});
navigator.mediaDevices?.addEventListener?.("devicechange", () => {
  refreshAudioDevices();
});

window.flipStartup.load().then((state) => {
  applyState(state);
  refreshAudioDevices();
}).catch((error) => {
  showNote(error.message || "Could not load settings.", false);
});

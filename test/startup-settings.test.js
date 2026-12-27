import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mergeSettings } from "../src/logic/settings.js";
import { logLevelAllows } from "../src/logic/log-level.js";
import {
  mergeEnvText,
  startupEnvChanges,
  startupPublicState,
} from "../src/logic/env-file.js";
import {
  API_KEY_PAGES,
  STARTUP_CHANNELS,
  apiKeyPageUrl,
  keyFieldView,
  startupControlPlan,
  startupSettingsPatch,
  startupWindowOptions,
} from "../src/logic/startup-window.js";

const SECRET = "sk-ant-secret-value";

test("env merges keep untouched keys and never return the secret", () => {
  const original = [
    "# keep me",
    `ANTHROPIC_API_KEY=${SECRET}`,
    "ELEVENLABS_API_KEY=el-old",
    "OTHER=leave-this",
    "",
  ].join("\n");
  const state = startupPublicState({ voiceSpeed: 1.2, logLevel: "info", startWithWindows: true }, original);
  assert.equal(state.hasClaudeKey, true);
  assert.equal(state.hasElevenLabsKey, true);
  assert.equal(state.hasXaiKey, false);
  assert.equal(state.hasDiscordWebhook, false);
  assert.equal(JSON.stringify(state).includes(SECRET), false);
  assert.equal(state.voiceSpeed, 1.2);
  assert.equal(state.characterMinimized, false);
  assert.equal(startupPublicState({}, "", { characterMinimized: true }).characterMinimized, true);

  const changes = startupEnvChanges({
    anthropic: { value: "" },
    xai: { value: "xai-new" },
    discord: { value: "https://discord.example/hook", clear: false },
    elevenlabs: { value: "", clear: true },
  });
  assert.equal(Object.values(changes).includes(SECRET), false);
  assert.equal(changes.ANTHROPIC_API_KEY, undefined);
  const merged = mergeEnvText(original, changes);
  assert.match(merged, new RegExp(`ANTHROPIC_API_KEY=${SECRET}`));
  assert.match(merged, /XAI_API_KEY=xai-new/);
  assert.match(merged, /DISCORD_WEBHOOK_URL=https:\/\/discord\.example\/hook/);
  assert.match(merged, /OTHER=leave-this/);
  assert.match(merged, /# keep me/);
  assert.equal(merged.includes("ELEVENLABS_API_KEY"), false);
  assert.equal(startupPublicState({}, merged).hasElevenLabsKey, false);
  assert.equal(startupPublicState({}, merged).hasXaiKey, true);
});

test("the Discord webhook field shows Saved on load and after save", () => {
  const secret = "https://discord.com/api/webhooks/99/hook-token";
  const loaded = startupPublicState({}, [
    "ANTHROPIC_API_KEY=sk-ant",
    "ELEVENLABS_API_KEY=el",
    "XAI_API_KEY=xai",
    `DISCORD_WEBHOOK_URL=${secret}`,
  ].join("\n"));
  const onLoad = keyFieldView(loaded);
  assert.equal(onLoad.discord.placeholder, "Saved");
  assert.equal(onLoad.discord.value, "");
  assert.equal(onLoad.anthropic.placeholder, "Saved");
  assert.equal(onLoad.elevenlabs.placeholder, "Saved");
  assert.equal(onLoad.xai.placeholder, "Saved");
  assert.equal(JSON.stringify(onLoad).includes(secret), false);

  const before = "ANTHROPIC_API_KEY=sk-ant\n";
  const written = mergeEnvText(before, startupEnvChanges({
    discord: { value: secret },
    anthropic: { value: "" },
  }));
  const afterSave = keyFieldView(startupPublicState({}, written));
  assert.match(written, new RegExp(`DISCORD_WEBHOOK_URL=${secret}`));
  assert.match(written, /ANTHROPIC_API_KEY=sk-ant/);
  assert.equal(afterSave.discord.placeholder, "Saved");
  assert.equal(afterSave.discord.value, "");
  assert.equal(JSON.stringify(afterSave).includes("hook-token"), false);

  const kept = mergeEnvText(written, startupEnvChanges({ discord: { value: "" } }));
  assert.match(kept, /DISCORD_WEBHOOK_URL=/);
  assert.equal(keyFieldView(startupPublicState({}, kept)).discord.placeholder, "Saved");
});

test("a startup settings patch keeps playbackRate and the other saved fields", () => {
  const previous = mergeSettings({
    voiceSpeed: 1.2,
    logLevel: "debug",
    tts: { elevenlabs: { playbackRate: 1, speed: 1 }, xai: { speed: 1.2, voiceId: "liora" } },
    graphics: { disableHardwareAcceleration: false },
    model: "claude-sonnet-5-5",
  }).settings;
  const checked = startupSettingsPatch({
    startWithWindows: false,
    voiceSpeed: 1.2,
  });
  assert.equal(checked.ok, true);
  assert.equal("logLevel" in checked.patch, false);
  assert.deepEqual(Object.keys(checked.patch).sort(), ["startWithWindows", "voiceSpeed"]);
  const next = mergeSettings({ ...previous, ...checked.patch });
  assert.equal(next.warnings.length, 0);
  assert.equal(next.settings.voiceSpeed, 1.2);
  assert.equal(next.settings.logLevel, "debug");
  const explicit = startupSettingsPatch({ startWithWindows: true, voiceSpeed: 1.2, logLevel: "warn" });
  assert.equal(explicit.ok, true);
  assert.equal(explicit.patch.logLevel, "warn");
  assert.equal(next.settings.startWithWindows, false);
  assert.equal(next.settings.tts.elevenlabs.playbackRate, 1);
  assert.equal(next.settings.tts.xai.speed, 1.2);
  assert.equal(next.settings.tts.xai.voiceId, "liora");
  assert.equal(next.settings.graphics.disableHardwareAcceleration, false);
  assert.equal(next.settings.model, "claude-sonnet-5-5");
  const oldFile = mergeSettings({ tts: { elevenlabs: { playbackRate: 1 } } });
  assert.equal(oldFile.settings.voiceSpeed, 1.2);
  assert.equal(oldFile.settings.logLevel, "info");
  assert.equal(oldFile.settings.tts.elevenlabs.playbackRate, 1);
});

test("startup controls move Flip and leave the control panel open", () => {
  assert.deepEqual(startupControlPlan("minimize"), {
    window: null,
    quit: false,
    showCharacter: false,
    hideCharacter: false,
    toggleCharacter: true,
    stopCharacter: false,
    save: false,
  });
  assert.equal(startupControlPlan("minimize").window, null);
  assert.deepEqual(startupControlPlan("close"), {
    window: null,
    quit: false,
    showCharacter: false,
    hideCharacter: true,
    stopCharacter: true,
    save: false,
  });
  assert.deepEqual(startupControlPlan("start"), {
    window: null,
    quit: false,
    showCharacter: true,
    hideCharacter: false,
    stopCharacter: false,
    save: true,
  });
  assert.equal(startupControlPlan("titlebar"), null);
  const options = startupWindowOptions();
  assert.equal(options.width, 1160);
  assert.equal(options.height, 820);
  assert.equal(options.autoHideMenuBar, true);
  assert.equal(options.title, "Flip");
  assert.equal(options.backgroundColor, "#14151c");
  assert.equal(options.center, true);
  assert.equal(logLevelAllows("debug", "info"), false);
  assert.equal(logLevelAllows("info", "info"), true);
  assert.equal(logLevelAllows("debug", "debug"), true);

  const main = readFileSync(new URL("../src/main/app-session.js", import.meta.url), "utf8");
  const preload = readFileSync(new URL("../src/preload/startup.cjs", import.meta.url), "utf8");
  for (const channel of Object.values(STARTUP_CHANNELS)) {
    assert.equal(main.includes(`"${channel}"`), true, channel);
    assert.equal(preload.includes(`"${channel}"`), true, channel);
  }
  assert.match(main, /openSettingsWindow\(\)/);
  assert.match(main, /runStartupControl\("close"\)/);
  assert.match(main, /runStartupControl\("start"\)/);
  assert.match(main, /runStartupControl\("minimize"\)/);
});

test("the Discord Webhook pill uses the same optional tag as ElevenLabs", () => {
  const html = readFileSync(new URL("../src/renderer/startup/index.html", import.meta.url), "utf8");
  const css = readFileSync(new URL("../src/renderer/startup/startup.css", import.meta.url), "utf8");
  const eleven = html.slice(html.indexOf('class="pill eleven-pill"'), html.indexOf("</label>", html.indexOf("elevenlabs")));
  const discord = html.slice(html.indexOf('class="pill discord-pill"'), html.indexOf("</label>", html.indexOf('class="pill discord-pill"')));
  const tag = '<span class="optional">*optional</span>';
  const grok = html.slice(html.indexOf('class="grok-block"'), html.indexOf('class="discord-row"'));
  assert.equal(eleven.includes(tag), true);
  assert.equal(discord.includes(tag), true);
  assert.equal(grok.includes(tag), true);
  assert.match(grok, /Grok \/ xAI \(voice & Grok chat\)/);
  assert.match(grok, /class="grok-hint">Used for Flip's voice and Grok chat\. Still needed for voice when Claude is answering\./);
  assert.match(css, /\.grok-hint \{[\s\S]*#ff9a52/);
  assert.match(css, /\.eleven-pill \{ position: relative; \}/);
  assert.match(css, /\.discord-pill \{[\s\S]*position: relative;/);
  assert.match(css, /\.optional \{[\s\S]*top: 4px;[\s\S]*right: 12px;[\s\S]*#ff9a52/);
  assert.match(css, /\.api-row,\s*\.discord-row \{[\s\S]*gap: 16px;[\s\S]*height: 52px;/);
  assert.match(css, /\.test-discord \{[\s\S]*width: 82px;[\s\S]*height: 52px;/);
});

test("API key buttons open only the three official key pages", () => {
  const html = readFileSync(new URL("../src/renderer/startup/index.html", import.meta.url), "utf8");
  const css = readFileSync(new URL("../src/renderer/startup/startup.css", import.meta.url), "utf8");
  const main = readFileSync(new URL("../src/main/app-session.js", import.meta.url), "utf8");
  const keys = html.slice(html.indexOf(">API keys<"), html.indexOf(">Preferences<"));
  const discord = keys.slice(keys.indexOf('class="discord-row"'));
  assert.equal(keys.match(/class="api-link-btn"/g).length, 3);
  assert.match(keys, /data-provider="anthropic"/);
  assert.match(keys, /data-provider="elevenlabs"/);
  assert.match(keys, /data-provider="xai"/);
  assert.match(keys, /aria-label="Open Claude API keys in browser"/);
  assert.match(keys, /aria-label="Open ElevenLabs API keys in browser"/);
  assert.match(keys, /aria-label="Open Grok \/ xAI API keys in browser"/);
  assert.match(keys, /m21\.44 11\.05-9\.19 9\.19a6 6 0 0 1-8\.49-8\.49/);
  assert.equal(discord.includes("api-link-btn"), false);
  assert.match(discord, /id="test-discord"/);
  assert.match(css, /\.api-link-btn \{[\s\S]*width: 82px;[\s\S]*height: 52px;[\s\S]*border-radius: 18px;[\s\S]*#f0732a 0%, #df5b16 100%[\s\S]*color: #fff8f2;/);
  assert.match(css, /\.api-link-btn svg \{ width: 22px; height: 22px; \}/);
  assert.equal(apiKeyPageUrl("anthropic"), API_KEY_PAGES.anthropic);
  assert.equal(apiKeyPageUrl("elevenlabs"), "https://elevenlabs.io/app/api/api-keys");
  assert.equal(apiKeyPageUrl("xai"), "https://console.x.ai/team/default/api-keys");
  assert.equal(apiKeyPageUrl(" Anthropic "), API_KEY_PAGES.anthropic);
  for (const bad of ["", "discord", "https://platform.claude.com/settings/keys", "https://evil.example/keys", "javascript:alert(1)", "anthropic/../xai"]) {
    assert.equal(apiKeyPageUrl(bad), "", bad);
  }
  assert.match(main, /const url = apiKeyPageUrl\(provider\)/);
  assert.match(main, /if \(!url\) return \{ ok: false/);
  assert.match(main, /shell\.openExternal\(url\)/);
});

test("startup preferences drop Log Level and the two pills fill the stack", () => {
  const html = readFileSync(new URL("../src/renderer/startup/index.html", import.meta.url), "utf8");
  const css = readFileSync(new URL("../src/renderer/startup/startup.css", import.meta.url), "utf8");
  const page = readFileSync(new URL("../src/renderer/startup/startup.js", import.meta.url), "utf8");
  const prefs = html.slice(html.indexOf(">Preferences<"), html.indexOf(">Controls<"));
  assert.equal(prefs.includes("Log Level"), false);
  assert.equal(prefs.includes('id="level"'), false);
  assert.match(prefs, /Start with Windows/);
  assert.match(prefs, /Voice Speed/);
  assert.equal(prefs.includes("Answer with"), false);
  assert.match(page, /qaProvider/);
  assert.equal(page.includes('getElementById("level")'), false);
  assert.equal(page.includes("logLevel"), false);
  assert.match(css, /\.pref-pills,\s*\.control-pills \{[\s\S]*height: 176px;/);
  assert.match(css, /\.pref-pills \{ gap: 12px; \}/);
  assert.match(css, /\.pref-pills \.pill \{[\s\S]*flex: 1;[\s\S]*height: 82px;/);
  assert.match(css, /\.control-pills \.action \{ height: 52px; \}/);
});

test("the startup panel marks ElevenLabs optional and shows a Monitors row", () => {
  const html = readFileSync(new URL("../src/renderer/startup/index.html", import.meta.url), "utf8");
  const css = readFileSync(new URL("../src/renderer/startup/startup.css", import.meta.url), "utf8");
  assert.match(html, /<span class="optional">\*optional<\/span>/);
  assert.match(html, /name="elevenlabs"/);
  assert.match(css, /\.optional[\s\S]*#ff9a52/);
  assert.match(html, /<h2 class="commands-title">Monitors<\/h2>/);
  assert.match(html, /View Monitor Choices/);
  assert.match(html, /id="open-monitors"/);
  assert.match(html, /id="monitors"/);
  assert.match(html, /id="identify-monitors"/);
  assert.match(html, /class="control-pills"/);
  assert.match(css, /\.control-pills[\s\S]*height: 176px/);
});

test("the voice commands view explains how Flip picks a monitor", () => {
  const html = readFileSync(new URL("../src/renderer/startup/index.html", import.meta.url), "utf8");
  const view = html.slice(html.indexOf('id="commands"'), html.indexOf("</ul>", html.indexOf('id="commands"')));
  assert.match(view, /<strong>Hey Flip<\/strong><span>Wake Flip and ask a question\. Flip picks a quick answer or a deeper search on its own\.<\/span>/);
  assert.equal(view.includes("Hey Flip fast"), false);
  assert.equal(view.includes("Hey Flip hard"), false);
  assert.equal(view.includes("local"), false);
  assert.match(view, /<strong>Monitor Targeting<\/strong>/);
  assert.match(view, /Keep your mouse on the monitor you're asking about, or name the monitor in your question \(for example, "on monitor 1" or "on monitor 2"\)\./);
  assert.match(view, /class="command-note"/);
  const search = view.indexOf('<li class="command-note"><strong>X Search</strong>');
  const monitor = view.indexOf("<strong>Monitor Targeting</strong>");
  assert.ok(search > 0 && search < monitor);
  assert.match(view, /Say "search on X", "check X", "on X", or mention Twitter or tweets\./);
  assert.match(view, /Leave the tweet on screen, or name the @handle/);
  assert.match(view, /what people on X are saying right now/);
  assert.match(view, /last 12 hours/);
});

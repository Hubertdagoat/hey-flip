/**
 * Merge API keys into a .env file without dropping the other lines.
 * Callers that talk to the window only learn whether a key is present.
 */

export const STARTUP_ENV_KEYS = {
  anthropic: "ANTHROPIC_API_KEY",
  elevenlabs: "ELEVENLABS_API_KEY",
  xai: "XAI_API_KEY",
  discord: "DISCORD_WEBHOOK_URL",
};

function parseEnvLine(line) {
  const match = String(line).match(/^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
  if (!match) return null;
  return { prefix: match[1], key: match[2], raw: match[3] };
}

function unquote(raw) {
  const text = String(raw ?? "").trim();
  if (text.length >= 2) {
    const quote = text[0];
    if ((quote === '"' || quote === "'") && text.endsWith(quote)) return text.slice(1, -1);
  }
  return text;
}

function formatValue(value) {
  const text = String(value);
  if (/[\s#"'\\]/.test(text)) return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  return text;
}

/** Booleans for the window. The secret values stay in the main process. */
export function startupKeyFlags(presence) {
  return {
    hasClaudeKey: Boolean(presence?.anthropic),
    hasElevenLabsKey: Boolean(presence?.elevenlabs),
    hasXaiKey: Boolean(presence?.xai),
    hasDiscordWebhook: Boolean(presence?.discord),
  };
}

/** Preferences plus key flags. Nothing in here is a secret. */
export function startupPublicState(settings, envText, { characterMinimized = false } = {}) {
  return {
    ...startupKeyFlags(envKeyPresence(envText)),
    startWithWindows: settings?.startWithWindows !== false,
    voiceSpeed: Number.isFinite(Number(settings?.voiceSpeed)) ? Number(settings.voiceSpeed) : 1.2,
    qaProvider: settings?.qaProvider === "claude" || settings?.qaProvider === "grok" ? settings.qaProvider : "none",
    claudeModel: typeof settings?.claudeModel === "string" && settings.claudeModel ? settings.claudeModel : "claude-sonnet-5-5",
    grokModel: typeof settings?.grok?.model === "string" && settings.grok.model ? settings.grok.model : "grok-4.3",
    logLevel: settings?.logLevel || "info",
    characterMinimized: Boolean(characterMinimized),
    audioInputDeviceId: typeof settings?.audioInputDeviceId === "string" ? settings.audioInputDeviceId : "",
    audioInputDeviceLabel: typeof settings?.audioInputDeviceLabel === "string" ? settings.audioInputDeviceLabel : "",
    audioOutputDeviceId: typeof settings?.audioOutputDeviceId === "string" ? settings.audioOutputDeviceId : "",
    audioOutputDeviceLabel: typeof settings?.audioOutputDeviceLabel === "string" ? settings.audioOutputDeviceLabel : "",
  };
}

/** One saved value. Callers must not log it. */
export function envValue(text, name) {
  for (const line of String(text || "").split(/\r?\n/)) {
    const parsed = parseEnvLine(line);
    if (parsed && parsed.key === name) return unquote(parsed.raw);
  }
  return "";
}

/** Which startup keys already have a non-empty value. Values are not returned. */
export function envKeyPresence(text) {
  const present = {
    anthropic: false,
    elevenlabs: false,
    xai: false,
    discord: false,
  };
  for (const line of String(text || "").split(/\r?\n/)) {
    const parsed = parseEnvLine(line);
    if (!parsed || !unquote(parsed.raw)) continue;
    for (const [id, name] of Object.entries(STARTUP_ENV_KEYS)) {
      if (parsed.key === name) present[id] = true;
    }
  }
  return present;
}

/**
 * Changes from the startup form. An empty field keeps the saved key.
 * clear removes it. A new non-empty value replaces it.
 */
export function startupEnvChanges(fields) {
  const changes = {};
  for (const [id, name] of Object.entries(STARTUP_ENV_KEYS)) {
    const field = fields?.[id];
    if (!field || typeof field !== "object") continue;
    if (field.clear) {
      changes[name] = null;
      continue;
    }
    const value = typeof field.value === "string" ? field.value.replace(/[\r\n]/g, "").trim() : "";
    if (value) changes[name] = value;
  }
  return changes;
}

/** Apply key changes. Unknown lines, comments, and untouched keys stay. */
export function mergeEnvText(text, changes = {}) {
  const source = String(text || "");
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const lines = source.split(/\r?\n/);
  const seen = new Set();
  const next = [];
  for (const line of lines) {
    const parsed = parseEnvLine(line);
    if (!parsed || !Object.prototype.hasOwnProperty.call(changes, parsed.key)) {
      next.push(line);
      continue;
    }
    seen.add(parsed.key);
    const value = changes[parsed.key];
    if (value == null || value === "") continue;
    next.push(`${parsed.prefix}${parsed.key}=${formatValue(value)}`);
  }
  for (const [key, value] of Object.entries(changes)) {
    if (seen.has(key) || value == null || value === "") continue;
    if (next.length && next[next.length - 1] === "") next.splice(next.length - 1, 0, `${key}=${formatValue(value)}`);
    else next.push(`${key}=${formatValue(value)}`);
  }
  if (!next.length) return "";
  const body = next.join(newline);
  return body.endsWith(newline) ? body : `${body}${newline}`;
}

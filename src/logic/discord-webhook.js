/**
 * A one-shot Discord webhook check. The URL and its token stay out of
 * every error string and every log line.
 */

const HOSTS = new Set([
  "discord.com",
  "ptb.discord.com",
  "canary.discord.com",
  "discordapp.com",
]);

export const DISCORD_TEST_MESSAGE = "Flip is connected! Your Discord webhook is working.";
export const DISCORD_EMBED_COLOR = 0xff9a52;

export function truncateWithEllipsis(text, maxLen) {
  const value = String(text ?? "");
  const max = Math.max(0, Math.floor(Number(maxLen) || 0));
  if (value.length <= max) return value;
  if (max < 3) return value.slice(0, max);
  return `${value.slice(0, max - 3)}...`;
}

function secondsLabel(ms) {
  const seconds = Math.max(0, Number(ms) || 0) / 1000;
  return `${seconds.toFixed(1)}s`;
}

export function buildDiscordQaEmbed({ question, answer, totalMs = 0, xSearchMs = 0, timestamp } = {}) {
  const asked = String(question || "").trim();
  const stamp = timestamp ? new Date(timestamp) : new Date();
  const iso = Number.isNaN(stamp.getTime()) ? new Date().toISOString() : stamp.toISOString();
  let footer = `Total ${secondsLabel(totalMs)}`;
  if (Number(xSearchMs) > 0) footer += ` · X search ${secondsLabel(xSearchMs)}`;
  return {
    title: asked ? truncateWithEllipsis(asked, 256) : "Flip Q&A",
    description: truncateWithEllipsis(String(answer || ""), 2000),
    color: DISCORD_EMBED_COLOR,
    footer: { text: footer },
    timestamp: iso,
  };
}

export function validateDiscordWebhookUrl(rawUrl) {
  const text = String(rawUrl || "").trim();
  if (!text) return { ok: false, error: "Add a Discord webhook URL first." };
  let url;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, error: "Not a valid Discord webhook URL." };
  }
  if (url.protocol !== "https:") return { ok: false, error: "Not a valid Discord webhook URL." };
  if (!HOSTS.has(url.hostname.toLowerCase())) return { ok: false, error: "Not a valid Discord webhook URL." };
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0] !== "api" || parts[1] !== "webhooks" || !parts[2] || !parts[3]) {
    return { ok: false, error: "Not a valid Discord webhook URL." };
  }
  return { ok: true, url: url.toString() };
}

export async function sendDiscordWebhookTest(url, { fetchImpl = globalThis.fetch, timeoutMs = 8000 } = {}) {
  const checked = validateDiscordWebhookUrl(url);
  if (!checked.ok) return { ok: false, error: checked.error };
  try {
    const response = await fetchImpl(checked.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "Flip",
        content: DISCORD_TEST_MESSAGE,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response?.ok) return { ok: true, message: "Discord test sent!" };
    const status = Number(response?.status) || 0;
    return {
      ok: false,
      status,
      error: status ? `Discord returned HTTP ${status}.` : "Discord webhook test failed.",
    };
  } catch (error) {
    const name = String(error?.name || "");
    if (name === "TimeoutError" || name === "AbortError") {
      return { ok: false, error: "Discord webhook test timed out." };
    }
    return { ok: false, error: "Could not reach Discord." };
  }
}

export async function sendDiscordQaWebhook(url, payload, { fetchImpl = globalThis.fetch, timeoutMs = 8000 } = {}) {
  const text = String(url || "").trim();
  if (!text) return { ok: false, skipped: true };
  const checked = validateDiscordWebhookUrl(text);
  if (!checked.ok) return { ok: false, error: checked.error };
  const embeds = Array.isArray(payload?.embeds) ? payload.embeds : [payload];
  try {
    const response = await fetchImpl(checked.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "Flip", embeds }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response?.ok) return { ok: true };
    const status = Number(response?.status) || 0;
    return {
      ok: false,
      status,
      error: status ? `Discord returned HTTP ${status}.` : "Discord webhook post failed.",
    };
  } catch (error) {
    const name = String(error?.name || "");
    if (name === "TimeoutError" || name === "AbortError") {
      return { ok: false, error: "Discord webhook post timed out." };
    }
    return { ok: false, error: "Could not reach Discord." };
  }
}

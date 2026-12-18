/**
 * The readable question log in Flip's saved folder.
 * Times are America/Denver. Entries older than 7 days are dropped.
 * Screenshots are not stored here.
 */

export const HISTORY_ZONE = "America/Denver";
export const HISTORY_DAYS = 7;

export function formatDenver(date) {
  const value = date instanceof Date ? date : new Date(date);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: HISTORY_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(value);
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")}`;
}

export function pruneHistory(entries, now, days = HISTORY_DAYS) {
  const cutoff = now - days * 24 * 60 * 60 * 1000;
  return (entries || [])
    .filter((entry) => Number(entry?.at) >= cutoff)
    .sort((a, b) => b.at - a.at);
}

/**
 * The words the user said. Ask-flow stores them as `question`. Older
 * history rows stored the same text as `transcript`.
 */
export function historyQuestion(entry) {
  if (entry?.question != null && String(entry.question).trim()) return String(entry.question);
  if (entry?.transcript != null) return String(entry.transcript);
  return "";
}

export function formatHistoryEntry(entry) {
  return [
    `## ${formatDenver(entry.at)}`,
    "",
    `**You:** ${historyQuestion(entry)}`,
    "",
    `**Flip:** ${entry.answer}`,
    "",
  ].join("\n");
}

export function renderHistory(entries) {
  const body = (entries || []).map(formatHistoryEntry).join("\n");
  if (!body) return "# Flip question history\n\nNo questions in the last 7 days.\n";
  return `# Flip question history\n\n${body}`;
}

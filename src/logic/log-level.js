/** Which log lines are written. info keeps error, warn, and info. */

export const LOG_RANK = { error: 0, warn: 1, info: 2, debug: 3 };

export function logLevelAllows(messageLevel, configured = "info") {
  const cap = LOG_RANK[String(configured || "info").toLowerCase()];
  const rank = LOG_RANK[String(messageLevel || "info").toLowerCase()];
  return (rank ?? LOG_RANK.info) <= (cap ?? LOG_RANK.info);
}

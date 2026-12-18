/**
 * What a Claude reply costs, and the daily totals on the tray.
 *
 * Prices are USD per million tokens, except web search, which is USD per
 * thousand searches. Edit them in settings.json under models.prices.
 * Haiku 5.5 charges more when the prompt (input + cache) is over 100,000 tokens.
 */

export const COST_HISTORY_DAYS = 90;

export function emptyCosts() {
  return { days: {} };
}

export function localDateKey(date) {
  const value = date instanceof Date ? date : new Date(date);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function shiftDateKey(key, days) {
  const [year, month, day] = String(key).split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function num(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

/** How many web searches one Messages response reported. */
export function searchUseCount(usage) {
  return num(usage?.server_tool_use?.web_search_requests) || num(usage?.web_search_requests);
}

function rate(table, name, longName, long) {
  const chosen = long && table[longName] != null ? table[longName] : table[name];
  const number = Number(chosen);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

/**
 * One Messages API response. Token fields are billed separately.
 * Cache write uses the 5-minute price unless the response splits out a 1-hour write.
 */
export function costOfUsage(usage, prices, model) {
  const table = prices?.[model];
  const input = num(usage?.input_tokens);
  const output = num(usage?.output_tokens);
  const cacheRead = num(usage?.cache_read_input_tokens);
  const writeTotal = num(usage?.cache_creation_input_tokens);
  const write5m = num(usage?.cache_creation?.ephemeral_5m_input_tokens);
  const write1h = num(usage?.cache_creation?.ephemeral_1h_input_tokens);
  let five = write5m;
  let hour = write1h;
  if (five + hour === 0) five = writeTotal;
  else if (writeTotal > five + hour) five += writeTotal - five - hour;

  const searches = searchUseCount(usage);
  const perThousand = Number(prices?.webSearchPerThousand);
  const searchEach = Number.isFinite(perThousand) && perThousand >= 0 ? perThousand / 1000 : 0;
  const searchUsd = searches * searchEach;

  if (!table || typeof table !== "object") {
    return { usd: searchUsd, searches, known: false };
  }

  const prompt = input + cacheRead + five + hour;
  const long = table.longContextTokens != null && prompt > Number(table.longContextTokens);
  const tokensUsd = (
    input * rate(table, "input", "longInput", long)
    + output * rate(table, "output", "longOutput", long)
    + cacheRead * rate(table, "cacheRead", "longCacheRead", long)
    + five * rate(table, "cacheWrite", "longCacheWrite", long)
    + hour * rate(table, "cacheWrite1h", "longCacheWrite1h", long)
  ) / 1_000_000;

  return { usd: tokensUsd + searchUsd, searches, known: true };
}

function blankDay() {
  return { usd: 0, asks: 0, fast: 0, hard: 0 };
}

export function pruneCostDays(days, todayKey, keep = COST_HISTORY_DAYS) {
  const cutoff = shiftDateKey(todayKey, -(keep - 1));
  const next = {};
  for (const [key, value] of Object.entries(days || {})) {
    if (key >= cutoff && key <= todayKey) next[key] = value;
  }
  return next;
}

export function applyCostEvent(store, event) {
  const today = localDateKey(event.at || new Date());
  const days = pruneCostDays(store?.days, today);
  const day = { ...blankDay(), ...(days[today] || {}) };
  if (event.type === "ask") {
    day.asks += 1;
    if (event.tier === "fast") day.fast += 1;
    else day.hard += 1;
  } else if (event.type === "usd") {
    day.usd += Number(event.usd) || 0;
  }
  days[today] = day;
  return { days };
}

export function dayTotals(store, dateKey) {
  return { ...blankDay(), ...(store?.days?.[dateKey] || {}) };
}

export function formatCostUsd(usd) {
  const amount = Number(usd) || 0;
  if (amount > 0 && amount < 0.01) return "<$0.01";
  return `$${amount.toFixed(2)}`;
}

export function formatTrayCost(day) {
  const asks = Number(day?.asks) || 0;
  const word = asks === 1 ? "ask" : "asks";
  return `Flip — Today: ${formatCostUsd(day?.usd)} · ${asks} ${word}`;
}

/**
 * Read monitor mentions out of a transcript.
 *
 * Examples that work:
 *   "what's on monitor one"      → monitor 1
 *   "check monitor 2"            → monitor 2
 *   "look at monitors 1 and 2"   → monitors 1 and 2
 *   "all monitors" / "all screens" → every connected monitor
 *   "all three"                  → monitors 1, 2, and 3
 *   "the second monitor"         → monitor 2
 *   "the left monitor"           → monitor 1 (the primary screen)
 *
 * If the sentence never names a screen, mode is "unspecified" and the
 * caller screenshots whatever monitor the mouse is on.
 *
 * Cardinal words ("one", "two") count only AFTER the word monitor/screen/
 * display, so "I have one monitor" is not treated as "monitor 1".
 * Ordinals ("first", "2nd") can sit in front: "the second monitor".
 */

const CARDINALS = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

const ORDINALS = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
};

const NOUNS = new Set(["monitor", "monitors", "screen", "screens", "display", "displays"]);
const CONNECTORS = new Set(["and", "or", "plus"]);

export function normalizeMonitorText(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[#]/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function range(count) {
  return Array.from({ length: count }, (_unused, index) => index + 1);
}

function splitValid(nums, count) {
  const monitors = [];
  const ignored = [];
  for (const value of [...new Set(nums)].sort((a, b) => a - b)) {
    if (value >= 1 && value <= count) monitors.push(value);
    else ignored.push(value);
  }
  if (!monitors.length) return { mode: "unspecified", monitors: [], ignored };
  return { mode: "listed", monitors, ignored };
}

function cardinalOrDigit(token) {
  if (/^\d+$/.test(token)) {
    const value = Number(token);
    return value > 0 && value < 100 ? value : null;
  }
  return CARDINALS[token] ?? null;
}

function ordinalToken(token) {
  if (!token) return null;
  if (ORDINALS[token]) return ORDINALS[token];
  const match = token.match(/^(\d+)(?:st|nd|rd|th)$/);
  if (!match) return null;
  const value = Number(match[1]);
  return value > 0 && value < 100 ? value : null;
}

function sideNumber(token, count) {
  if (count < 1) return null;
  if (token === "left") return 1;
  if (token === "right") return count;
  if (token === "middle" || token === "center") return Math.ceil(count / 2);
  return null;
}

function collectAfter(tokens, start, into) {
  let index = start;
  if (tokens[index] === "number" || tokens[index] === "no" || tokens[index] === "num") index += 1;
  let expectNumber = true;
  const end = Math.min(tokens.length, start + 10);
  for (; index < end; index += 1) {
    const token = tokens[index];
    const value = cardinalOrDigit(token);
    if (value != null) {
      into.add(value);
      expectNumber = false;
      continue;
    }
    if (!expectNumber && CONNECTORS.has(token)) {
      expectNumber = true;
      continue;
    }
    break;
  }
}

/**
 * @param {string} text Transcript.
 * @param {number} monitorCount How many screens are connected right now.
 * @returns {{ mode: "all" | "listed" | "unspecified", monitors: number[], ignored: number[] }}
 */
export function parseMonitorReferences(text, monitorCount) {
  const count = Math.max(0, Number(monitorCount) || 0);
  const norm = normalizeMonitorText(text);
  if (!norm || count === 0) return { mode: "unspecified", monitors: [], ignored: [] };

  // "all three" means screens 1, 2, and 3 specifically, even if a 4th exists.
  // Checked before the broader "all monitors" rule.
  if (/\ball (three|3)\b/.test(norm)) {
    return splitValid([1, 2, 3], count);
  }

  if (
    /\ball (of )?(the )?(monitors|screens|displays)\b/.test(norm) ||
    /\b(every|each) (monitor|screen|display)\b/.test(norm) ||
    /\ball of (them|the monitors|the screens|the displays)\b/.test(norm) ||
    /\b(both) (of )?(the )?(monitors|screens|displays)\b/.test(norm)
  ) {
    return { mode: "all", monitors: range(count), ignored: [] };
  }

  const tokens = norm.split(" ");
  const found = new Set();
  for (let index = 0; index < tokens.length; index += 1) {
    if (!NOUNS.has(tokens[index])) continue;
    collectAfter(tokens, index + 1, found);
    const ordinal = ordinalToken(tokens[index - 1]);
    if (ordinal) found.add(ordinal);
    const side = sideNumber(tokens[index - 1], count);
    if (side) found.add(side);
  }

  if (!found.size) return { mode: "unspecified", monitors: [], ignored: [] };
  return splitValid([...found], count);
}

/** Short bubble note when they named a monitor that is not connected. */
export function fallbackNote(parsed) {
  if (!parsed.ignored?.length) return "";
  const label = parsed.ignored.join(" and ");
  if (parsed.mode === "unspecified") {
    return `There is no monitor ${label} here, so I used the screen under your mouse.`;
  }
  return `There is no monitor ${label} here, so I skipped it.`;
}

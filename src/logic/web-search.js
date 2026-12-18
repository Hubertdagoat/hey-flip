/**
 * Decide whether a question needs Anthropic's server-side web search.
 *
 * Search is off for questions the screenshot can answer (an error, a
 * button, a diagram). It is on when the words need anything beyond the
 * screen: prices and comparisons, live or current information, a lookup,
 * today, news, Twitter, a current status, and so on. A follow-up stays on
 * when this question needs it, or when an
 * earlier turn in the same conversation already did.
 *
 * This is a word check, not an extra model call.
 */

const RULES = [
  {
    id: "story",
    re: /\b(news|drama|situation|what happened|tell me (?:a little bit |a bit |more )?about (?:this|that|the))\b/,
  },
  {
    id: "person",
    // A person. "the battery dead" and "dead pixel" stay on the screen.
    re: /\b(?:is\s+(?:(?:he|she|they)|(?!the\b|a\b|an\b|this\b|that\b|it\b|my\b|your\b)\w+(?:\s+(?!pixel\b|battery\b|link\b|dead\b)\w+){0,6})|are\s+they)\s+dead\b/,
  },
  {
    id: "person",
    re: /\bwhen did\s+(?:\w+\s+){1,8}die\b/,
  },
  {
    id: "person",
    re: /\bdid\s+(?:(?:he|she|they)|(?!it\b|you\b|i\b|the\b|this\b|that\b|a\b|an\b|my\b|your\b)\w+(?:\s+\w+){0,5})\s+(?:die|get arrested|go to prison)\b/,
  },
  {
    id: "person",
    re: /\b(charged|prison|arrested|sentenced|convicted)\b/,
  },
  {
    id: "fact-check",
    re: /\b(is|was) (this|that|it) (really |actually )?(real|fake|true|false|legit|legitimate|a hoax)\b/,
  },
  {
    id: "fact-check",
    re: /\b(real or fake|true or false|fact[\s-]?check|debunk)\b/,
  },
  {
    id: "fact-check",
    re: /\b(hoax|rumou?r)\b/,
  },
  {
    id: "tweet",
    re: /\b(is|was) (this|that) (tweet|post|headline|news|story|article) (real|fake|true|false)\b/,
  },
  {
    id: "people-saying",
    re: /\b(are people saying|what are people saying|are they saying|are folks saying|anyone (?:is |was )?saying|saying anything about)\b/,
  },
  {
    id: "explicit-search",
    re: /\b(look (this |that |it )?up|search|google|find out)\b/,
  },
  {
    id: "fresh",
    re: /\b(right now|breaking news|latest|any updates on|trending|today|yesterday|currently|current|this morning|tonight|news|live)\b/,
  },
  {
    id: "weather",
    re: /\b(weather|forecast)\b/,
  },
  {
    id: "price",
    re: /\b(stock price|share price|price of|prices|priced|price|stock|shares)\b/,
  },
  {
    id: "compare",
    re: /\b(compare|comparison|good price|good deal|worth it|cheaper|cheapest)\b/,
  },
  {
    id: "retail",
    re: /\b(online|retailers|stores|amazon|walmart|ebay|reviews|rating)\b/,
  },
  {
    id: "score",
    re: /\b(score|who won)\b/,
  },
  {
    id: "today",
    re: /\b(today|yesterday)'?s (news|score|price|weather)\b/,
  },
  {
    id: "verify",
    re: /\b(did|has) (this|that|it) (really|actually) (happen|happened)\b/,
  },
  {
    id: "social",
    re: /\b(twitter|viral)\b/,
  },
  {
    id: "more-info",
    re: /\b(more information|more info|tell me more|when (?:this|that|it) happened)\b/,
  },
  {
    id: "status",
    re: /\b(still alive|hospital|current (?:status|condition)|is she okay|is he okay|are they okay|is the woman okay|is the man okay)\b/,
  },
  {
    id: "identify",
    re: /\b(what (?:tv |television )?show|what episode|which episode|what movie|what film|who is|who's|identify)\b/,
  },
];

/** These lookups go straight to Hard with web search, not Fast alone. */
export const HARD_SEARCH_RULES = new Set(["identify", "story", "person"]);

function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9'\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function matchRules(text) {
  const normalized = normalize(text);
  if (!normalized) return { needsSearch: false, rule: null };
  for (const rule of RULES) {
    if (rule.re.test(normalized)) return { needsSearch: true, rule: rule.id };
  }
  return { needsSearch: false, rule: null };
}

/**
 * @param {string} text
 * @param {{ prior?: Array<string | { question?: string }> }} [options]
 * @returns {{ needsSearch: boolean, rule: string | null }}
 */
export function needsWebSearch(text, options = {}) {
  const direct = matchRules(text);
  if (direct.needsSearch) return direct;
  for (const item of options.prior || []) {
    const earlier = matchRules(typeof item === "string" ? item : item?.question);
    if (earlier.needsSearch) return { needsSearch: true, rule: "follow-up" };
  }
  return direct;
}

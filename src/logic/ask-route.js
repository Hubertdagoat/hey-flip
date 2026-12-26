/**
 * Pick Fast or Hard from the question itself.
 *
 * Hey Flip no longer asks the user to say "fast" or "hard". This check
 * is local: no extra model call, so a simple screen question stays on
 * the Fast path. Hard is the old "hey flip hard" path: web, X, people,
 * identify, story, and questions that need deeper reasoning.
 */

import { needsWebSearch } from "./web-search.js";
import { asksForX } from "./x-search.js";

const DEEP = /\b(analy[sz]e|in depth|in detail|step by step|think (?:this |it )?through|pros and cons|root cause|debug|walk me through|reason about|what(?:'s| is) the best way)\b/;

function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9'\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * @param {string} text
 * @param {{ prior?: Array<string | { question?: string }> }} [options]
 * @returns {{ tier: "fast" | "hard", reason: string }}
 */
export function routeQuestion(text, options = {}) {
  const question = String(text || "").trim();
  if (!question) return { tier: "fast", reason: "empty" };
  const search = needsWebSearch(question, options);
  if (search.needsSearch) return { tier: "hard", reason: search.rule || "web" };
  if (asksForX(question)) return { tier: "hard", reason: "x" };
  if (DEEP.test(normalize(question))) return { tier: "hard", reason: "deep" };
  return { tier: "fast", reason: "screen" };
}

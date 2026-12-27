/**
 * Send one question to the selected Q&A provider.
 * Grok is the default. Claude stays available and unchanged.
 */

import { QA_PROVIDER_OFF, resolveQaProvider } from "../logic/qa-provider.js";
import { askClaude } from "./claude.js";
import { askGrok } from "./grok.js";

export async function askModel(input) {
  const provider = resolveQaProvider(input?.settings);
  if (provider === "claude") return askClaude(input);
  if (provider === "grok") return askGrok(input);
  throw new Error(QA_PROVIDER_OFF);
}

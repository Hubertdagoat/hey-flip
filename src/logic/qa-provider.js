/**
 * Which API answers Flip's questions.
 * Both providers start off until the user turns one on. Only one can be
 * on at a time. Turning the active one off leaves both off.
 */

export const QA_PROVIDERS = ["none", "grok", "claude"];
export const DEFAULT_QA_PROVIDER = "none";
export const CLAUDE_MODELS = ["claude-haiku-5-5", "claude-sonnet-5-5"];
export const DEFAULT_CLAUDE_MODEL = "claude-sonnet-5-5";
export const GROK_MODELS = [
  "grok-4.3",
  "grok-4.20-0309-non-reasoning",
  "grok-4.20-0309-reasoning",
  "grok-4.5",
  "grok-4.6",
  "grok-4.7",
];
export const DEFAULT_GROK_MODEL = "grok-4.3";
export const QA_PROVIDER_OFF = "Turn on Claude or Grok API under API Selection.";

export function resolveQaProvider(settings) {
  const value = String(settings?.qaProvider ?? "").trim().toLowerCase();
  if (value === "claude" || value === "grok") return value;
  return DEFAULT_QA_PROVIDER;
}

export function qaProviderChosen(settings) {
  const provider = resolveQaProvider(settings);
  return provider === "claude" || provider === "grok";
}

export function qaProviderLabel(provider) {
  const resolved = resolveQaProvider({ qaProvider: provider });
  if (resolved === "claude") return "Claude";
  if (resolved === "grok") return "Grok";
  return "None";
}

/** Clicking a provider toggle. The other provider turns off. */
export function toggleQaProvider(current, clicked) {
  const now = resolveQaProvider({ qaProvider: current });
  const next = clicked === "claude" || clicked === "grok" ? clicked : "none";
  return now === next ? "none" : next;
}

export function resolveClaudeModel(settings) {
  const named = String(settings?.claudeModel || settings?.models?.hard || "").trim();
  return CLAUDE_MODELS.includes(named) ? named : DEFAULT_CLAUDE_MODEL;
}

export function resolveGrokModel(settings) {
  const named = String(settings?.grok?.model || settings?.grokModel || "").trim();
  return GROK_MODELS.includes(named) ? named : DEFAULT_GROK_MODEL;
}

/**
 * Which API answers Flip's questions.
 * Grok is the default. Claude stays selectable. An unknown value falls
 * back to Grok so a missing setting still answers.
 */

export const QA_PROVIDERS = ["grok", "claude"];
export const DEFAULT_QA_PROVIDER = "grok";

export function resolveQaProvider(settings) {
  const value = String(settings?.qaProvider || "").trim().toLowerCase();
  return QA_PROVIDERS.includes(value) ? value : DEFAULT_QA_PROVIDER;
}

export function qaProviderLabel(provider) {
  return resolveQaProvider({ qaProvider: provider }) === "claude" ? "Claude" : "Grok";
}

export function nextQaProvider(provider) {
  return resolveQaProvider({ qaProvider: provider }) === "grok" ? "claude" : "grok";
}

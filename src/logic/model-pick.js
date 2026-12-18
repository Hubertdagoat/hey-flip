/**
 * The Fast / Hard buttons that appear after a single click.
 *
 * The click gate already waited 300ms, so this timer is only the 3 second
 * "nobody picked, use Fast" countdown. Choosing either button, or cancel,
 * stops that countdown. Cancel does not start an ask.
 */

export const MODEL_PICK_MS = 3000;
export const FAST_MODEL = "claude-haiku-5-5";
export const HARD_MODEL = "claude-sonnet-5-5";

export function resolveAskModel(settings, choice) {
  const models = settings?.models || {};
  if (choice === "hard") return models.hard || settings?.model || HARD_MODEL;
  return models.fast || FAST_MODEL;
}

export function createModelPick({
  ms = MODEL_PICK_MS,
  schedule = (fn, delay) => setTimeout(fn, delay),
  cancelSchedule = (id) => clearTimeout(id),
  onFast,
  onHard,
}) {
  let pending = null;

  function clearTimer() {
    if (pending == null) return false;
    cancelSchedule(pending.id);
    pending = null;
    return true;
  }

  return {
    isOpen() {
      return pending != null;
    },
    open() {
      clearTimer();
      const token = {};
      pending = token;
      token.id = schedule(() => {
        if (pending !== token) return;
        pending = null;
        onFast();
      }, ms);
    },
    choose(choice) {
      if (pending == null) return false;
      clearTimer();
      if (choice === "hard") onHard();
      else onFast();
      return true;
    },
    cancel() {
      return clearTimer();
    },
  };
}

/** The two menus sit in the same spot above Flip. Only one can be open. */
export function exclusiveMenus(which) {
  if (which === "actions") return { actions: true, models: false };
  if (which === "models") return { actions: false, models: true };
  return { actions: false, models: false };
}

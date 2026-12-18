/**
 * Single click vs double click.
 *
 * A second press within doubleMs (300) is a double-click and cancels the
 * single that was waiting. The single fires only after that window passes.
 * A drag is never a click: call cancel() or pass dragged: true.
 */

export function createClickGate({
  doubleMs = 300,
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancelSchedule = (id) => clearTimeout(id),
  onSingle,
  onDouble,
}) {
  let lastAt = null;
  let pending = null;

  function clearPending() {
    if (pending == null) return;
    cancelSchedule(pending.id);
    pending = null;
  }

  return {
    pointerUp({ at, dragged = false }) {
      if (dragged) {
        clearPending();
        lastAt = null;
        return "drag";
      }
      if (lastAt != null && at - lastAt <= doubleMs) {
        clearPending();
        lastAt = null;
        onDouble();
        return "double";
      }
      lastAt = at;
      clearPending();
      const token = {};
      pending = token;
      token.id = schedule(() => {
        if (pending !== token) return;
        pending = null;
        lastAt = null;
        onSingle();
      }, doubleMs);
      return "pending";
    },
    cancel() {
      clearPending();
      lastAt = null;
    },
  };
}

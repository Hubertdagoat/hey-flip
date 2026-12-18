/**
 * Decide what happens to old recordings.
 *
 * Active files older than 30 minutes move to the recycle folder.
 * Files that have been in recycle for more than 1 further hour are deleted.
 *
 * "Older than" is strict: a file that is exactly 30 minutes old stays.
 * The clock that matters for recycle is when the file was moved, not when
 * the screenshot was taken. The disk work is in retention-store.js.
 */

export const DEFAULT_RETENTION = {
  activeTtlMs: 30 * 60 * 1000,
  recycleTtlMs: 60 * 60 * 1000,
};

export function policyFromMinutes(activeMinutes, recycleMinutes) {
  return {
    activeTtlMs: activeMinutes * 60 * 1000,
    recycleTtlMs: recycleMinutes * 60 * 1000,
  };
}

/**
 * @param {Array<{ name: string, zone: "active" | "recycle", createdAt: number, recycledAt?: number | null }>} items
 * @param {number} now Milliseconds since epoch.
 * @param {{ activeTtlMs: number, recycleTtlMs: number }} policy
 * @returns {Array<{ type: "keep" | "move" | "delete", name: string }>}
 */
export function planRetention(items, now, policy = DEFAULT_RETENTION) {
  return items.map((item) => {
    if (item.zone === "recycle") {
      const recycledAt = item.recycledAt ?? item.createdAt;
      if (now - recycledAt > policy.recycleTtlMs) return { type: "delete", name: item.name };
      return { type: "keep", name: item.name };
    }
    if (now - item.createdAt > policy.activeTtlMs) return { type: "move", name: item.name };
    return { type: "keep", name: item.name };
  });
}

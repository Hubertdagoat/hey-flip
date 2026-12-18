import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, utimes, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { planRetention, DEFAULT_RETENTION, policyFromMinutes } from "../src/logic/retention.js";
import { rememberFile, sweepRetention } from "../src/logic/retention-store.js";

const MINUTE = 60 * 1000;

test("active files move after 30 minutes and recycle files delete after one more hour", () => {
  const now = 10_000_000;
  const actions = planRetention(
    [
      { name: "fresh.jpg", zone: "active", createdAt: now - 30 * MINUTE },
      { name: "old.jpg", zone: "active", createdAt: now - 30 * MINUTE - 1 },
      { name: "resting.wav", zone: "recycle", createdAt: 0, recycledAt: now - 60 * MINUTE },
      { name: "expired.wav", zone: "recycle", createdAt: 0, recycledAt: now - 60 * MINUTE - 1 },
    ],
    now,
    DEFAULT_RETENTION,
  );
  assert.deepEqual(
    actions.map((action) => action.type),
    ["keep", "move", "keep", "delete"],
  );
});

test("settings minutes become the retention windows", () => {
  const policy = policyFromMinutes(30, 60);
  assert.equal(policy.activeTtlMs, DEFAULT_RETENTION.activeTtlMs);
  assert.equal(policy.recycleTtlMs, DEFAULT_RETENTION.recycleTtlMs);
});

test("sweep moves old recordings into recycle and later deletes them", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "flip-retention-"));
  const activeDir = path.join(root, "recordings");
  const recycleDir = path.join(root, "recycle");
  const indexPath = path.join(root, "index.json");
  const now = Date.now();

  await writeFile(path.join(await ensure(activeDir), "old.jpg"), "old");
  await writeFile(path.join(activeDir, "fresh.jpg"), "fresh");
  await writeFile(path.join(activeDir, ".partial.jpg"), "ignore-me");
  await rememberFile(indexPath, { name: "old.jpg", createdAt: now - 31 * MINUTE });
  await rememberFile(indexPath, { name: "fresh.jpg", createdAt: now - 5 * MINUTE });

  const orphan = path.join(activeDir, "orphan.jpg");
  await writeFile(orphan, "orphan");
  const oldTime = new Date(now - 40 * MINUTE);
  await utimes(orphan, oldTime, oldTime);

  const first = await sweepRetention({
    activeDir,
    recycleDir,
    indexPath,
    now,
    policy: DEFAULT_RETENTION,
  });
  assert.deepEqual(first.moved.sort(), ["old.jpg", "orphan.jpg"]);
  assert.equal(first.deleted.length, 0);
  assert.equal(await stat(path.join(recycleDir, "old.jpg")).then(() => true), true);
  assert.equal(await stat(path.join(activeDir, "fresh.jpg")).then(() => true), true);
  assert.equal(await exists(path.join(activeDir, ".partial.jpg")), true);

  const index = JSON.parse(await readFile(indexPath, "utf8"));
  assert.equal(index.items["old.jpg"].zone, "recycle");
  assert.equal(index.items["old.jpg"].recycledAt, now);

  const second = await sweepRetention({
    activeDir,
    recycleDir,
    indexPath,
    now: now + 60 * MINUTE + 1,
    policy: DEFAULT_RETENTION,
  });
  assert.deepEqual(second.deleted.sort(), ["old.jpg", "orphan.jpg"]);
  assert.equal(await exists(path.join(recycleDir, "old.jpg")), false);
  // By the second sweep the "fresh" file is also past 30 minutes, so it
  // moves into recycle, but it has not sat there for an hour yet.
  assert.equal(second.deleted.includes("fresh.jpg"), false);
  assert.equal(await exists(path.join(recycleDir, "fresh.jpg")), true);

  await rm(root, { recursive: true, force: true });
});

test("two saves at once both stay in the index", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "flip-retention-lock-"));
  const indexPath = path.join(root, "index.json");
  await Promise.all([
    rememberFile(indexPath, { name: "a.jpg", createdAt: 1 }),
    rememberFile(indexPath, { name: "b.jpg", createdAt: 2 }),
  ]);
  const index = JSON.parse(await readFile(indexPath, "utf8"));
  assert.equal(index.items["a.jpg"].createdAt, 1);
  assert.equal(index.items["b.jpg"].createdAt, 2);
  await rm(root, { recursive: true, force: true });
});

async function ensure(dir) {
  const { mkdir } = await import("node:fs/promises");
  await mkdir(dir, { recursive: true });
  return dir;
}

async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

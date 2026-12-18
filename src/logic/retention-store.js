/**
 * Move and delete recording files on disk.
 *
 * The decisions themselves are pure and live in retention.js. This file
 * applies them. Saves and sweeps share a lock per index file so two writes
 * cannot drop each other's bookkeeping.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { planRetention } from "./retention.js";

const tails = new Map();

function lock(key, fn) {
  const previous = tails.get(key) || Promise.resolve();
  const run = previous.then(fn, fn);
  tails.set(key, run.then(() => {}, () => {}));
  return run;
}

function emptyIndex() {
  return { version: 1, items: {} };
}

async function readIndex(indexPath) {
  try {
    const raw = await fs.readFile(indexPath, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || typeof parsed.items !== "object" || parsed.items == null) {
      throw new Error("index shape");
    }
    return parsed;
  } catch (error) {
    if (error && error.code === "ENOENT") return emptyIndex();
    const broken = `${indexPath}.broken`;
    await fs.rename(indexPath, broken).catch(() => {});
    return emptyIndex();
  }
}

async function writeIndex(indexPath, index) {
  await fs.mkdir(path.dirname(indexPath), { recursive: true });
  const temporary = `${indexPath}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(index, null, 2)}\n`);
  await fs.rename(temporary, indexPath);
}

async function listFiles(dir) {
  let names = [];
  try {
    names = await fs.readdir(dir);
  } catch (error) {
    if (error && error.code === "ENOENT") return [];
    throw error;
  }
  const files = [];
  for (const name of names) {
    if (name.startsWith(".")) continue;
    const full = path.join(dir, name);
    const stat = await fs.stat(full);
    if (stat.isFile()) files.push({ name, mtimeMs: stat.mtimeMs });
  }
  return files;
}

async function adopt(index, dir, zone) {
  const files = await listFiles(dir);
  for (const file of files) {
    if (index.items[file.name]) continue;
    index.items[file.name] = {
      zone,
      createdAt: file.mtimeMs,
      recycledAt: zone === "recycle" ? file.mtimeMs : null,
    };
  }
}

async function dropMissing(index, activeDir, recycleDir) {
  for (const [name, meta] of Object.entries(index.items)) {
    const dir = meta.zone === "recycle" ? recycleDir : activeDir;
    try {
      await fs.access(path.join(dir, name));
    } catch {
      delete index.items[name];
    }
  }
}

/**
 * Record a file that was just written into the active folder.
 * The file itself must already be in place. This only updates the index.
 */
export function rememberFile(indexPath, { name, createdAt, zone = "active" }) {
  return lock(indexPath, async () => {
    const index = await readIndex(indexPath);
    index.items[name] = {
      zone,
      createdAt,
      recycledAt: zone === "recycle" ? createdAt : null,
    };
    await writeIndex(indexPath, index);
  });
}

/**
 * Apply the 30-minute / 1-hour policy. `now` is injectable for tests.
 * Returns which file names moved or were deleted.
 */
export function sweepRetention({ activeDir, recycleDir, indexPath, now, policy }) {
  return lock(indexPath, async () => {
    await fs.mkdir(activeDir, { recursive: true });
    await fs.mkdir(recycleDir, { recursive: true });
    const index = await readIndex(indexPath);
    await adopt(index, activeDir, "active");
    await adopt(index, recycleDir, "recycle");
    await dropMissing(index, activeDir, recycleDir);

    const items = Object.entries(index.items).map(([name, meta]) => ({
      name,
      zone: meta.zone,
      createdAt: meta.createdAt,
      recycledAt: meta.recycledAt,
    }));
    const actions = planRetention(items, now, policy);
    const summary = { moved: [], deleted: [], kept: [] };

    for (const action of actions) {
      if (action.type === "keep") {
        summary.kept.push(action.name);
        continue;
      }
      if (action.type === "move") {
        await fs.rename(path.join(activeDir, action.name), path.join(recycleDir, action.name));
        index.items[action.name].zone = "recycle";
        index.items[action.name].recycledAt = now;
        summary.moved.push(action.name);
        continue;
      }
      await fs.rm(path.join(recycleDir, action.name), { force: true });
      delete index.items[action.name];
      summary.deleted.push(action.name);
    }

    await writeIndex(indexPath, index);
    return summary;
  });
}

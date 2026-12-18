/**
 * Writes Question history.md in the saved folder.
 * The structured copy lives under local app data, not in the project.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { HISTORY_JSON, HISTORY_MD, SAVED } from "./paths.js";
import { historyQuestion, pruneHistory, renderHistory } from "../logic/history.js";
import { log } from "./log.js";

async function readEntries() {
  try {
    const raw = JSON.parse(await fs.readFile(HISTORY_JSON, "utf8"));
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

async function writeEntries(entries) {
  await fs.mkdir(path.dirname(HISTORY_JSON), { recursive: true });
  await fs.mkdir(SAVED, { recursive: true });
  const kept = pruneHistory(entries, Date.now());
  await fs.writeFile(HISTORY_JSON, `${JSON.stringify(kept, null, 2)}\n`);
  await fs.writeFile(HISTORY_MD, renderHistory(kept));
  return kept;
}

export async function pruneStoredHistory() {
  const entries = await readEntries();
  await writeEntries(entries);
}

export async function recordQuestion(entry = {}) {
  try {
    const entries = await readEntries();
    entries.push({
      at: entry.at ?? Date.now(),
      transcript: historyQuestion(entry),
      answer: entry.answer,
    });
    await writeEntries(entries);
  } catch (error) {
    log("error", `Could not write question history: ${error.message}`);
  }
}

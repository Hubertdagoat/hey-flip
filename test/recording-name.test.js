import test from "node:test";
import assert from "node:assert/strict";
import { recordingFilename } from "../src/logic/recording-name.js";

test("recording files use Denver local time", () => {
  const summer = new Date("2026-07-15T18:30:45Z");
  assert.equal(recordingFilename(summer), "Flip recording 2026-07-15 12-30-45.webm");
  const winter = new Date("2026-01-15T18:30:45Z");
  assert.equal(recordingFilename(winter), "Flip recording 2026-01-15 11-30-45.webm");
});

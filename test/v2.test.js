import test from "node:test";
import assert from "node:assert/strict";
import { V2 } from "../src/v2/stubs.js";

test("version 2 seams are still marked not built", () => {
  for (const key of ["idleBlink", "sleepWake", "wakeWord", "recallLastHalfHour"]) {
    assert.equal(V2[key].status, "not-built");
    assert.ok(V2[key].where);
  }
  assert.equal(V2.wakeWord.phrase, "hey flip");
});

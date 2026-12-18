import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { QWEN_MODEL_FOLDERS } from "../src/main/qwen-sidecar.js";

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "../qwen-server/qwen_server.py");

test("the server allowlist is the two CustomVoice folders", () => {
  const source = readFileSync(script, "utf8");
  assert.match(source, /"0\.6B": "Qwen3-TTS-12Hz-0\.6B-CustomVoice"/);
  assert.match(source, /"1\.7B": "Qwen3-TTS-12Hz-1\.7B-CustomVoice"/);
  assert.equal(QWEN_MODEL_FOLDERS["0.6B"], "Qwen3-TTS-12Hz-0.6B-CustomVoice");
  assert.equal(QWEN_MODEL_FOLDERS["1.7B"], "Qwen3-TTS-12Hz-1.7B-CustomVoice");
  assert.deepEqual(Object.keys(QWEN_MODEL_FOLDERS).sort(), ["0.6B", "1.7B"]);
});

test("the server speaker allowlist is Aiden, Ryan, and Serena", () => {
  const source = readFileSync(script, "utf8");
  const start = source.indexOf("SPEAKERS = {");
  const end = source.indexOf("def parse_args");
  const result = spawnSync("python3", ["-c", `${source.slice(start, end)}
assert canonical_speaker(None) == "Aiden"
assert canonical_speaker("") == "Aiden"
assert canonical_speaker("ryan") == "Ryan"
assert canonical_speaker("Serena") == "Serena"
assert canonical_speaker("Vivian") is None
print("ok")
`], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /ok/);
});

test("qwen_server rejects any model other than 0.6B or 1.7B", () => {
  for (const model of ["9B", "Qwen3-TTS-12Hz-0.6B-CustomVoice", "../qwen-models"]) {
    const result = spawnSync("python3", [script, "--parent-pid", "1", "--model", model], { encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Unknown Qwen model/);
    assert.match(result.stderr, /0\.6B/);
    assert.match(result.stderr, /1\.7B/);
  }
  const missing = spawnSync("python3", [script, "--parent-pid", "1"], { encoding: "utf8" });
  assert.notEqual(missing.status, 0);
});

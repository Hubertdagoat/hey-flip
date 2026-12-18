/**
 * Run every test file. Node's test runner only expands globs itself on
 * newer versions, and Windows PowerShell does not expand them either, so
 * this script hands Node the file list directly.
 *
 *   npm test
 */

import { readdir } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";

const directory = path.join(process.cwd(), "test");
const names = (await readdir(directory)).filter((name) => name.endsWith(".test.js")).sort();
if (!names.length) {
  console.error("No test files in test/.");
  process.exit(1);
}

const files = names.map((name) => path.join("test", name));
const child = spawn(process.execPath, ["--test", "--test-reporter=spec", ...files], {
  stdio: "inherit",
});

child.on("exit", (code) => {
  process.exit(code ?? 1);
});

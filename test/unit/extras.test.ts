import { test } from "node:test";
import assert from "node:assert/strict";
import { homedir } from "node:os";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { judge, poll, readField } from "../../src/tools/wait.js";
import { saveFile } from "../../src/files/save.js";
import type { CallResult } from "../../src/api/client.js";

const res = (status: number, body: unknown): CallResult => ({ status, body, url: "u", method: "GET", attempts: 1 });

test("readField walks dotted paths and tolerates missing parts", () => {
  assert.equal(readField({ status: { aggregated: "STATE_HEALTHY" } }, "status.aggregated"), "STATE_HEALTHY");
  assert.equal(readField({ status: null }, "status.aggregated"), undefined);
  assert.equal(readField("text", "a.b"), undefined);
});

test("judge: ready, failed, still waiting, gone", () => {
  const spec = { field: "status", until: ["Ready"], failOn: ["Failed"] };
  assert.deepEqual(judge(res(200, { status: "ready" }), spec), { done: true, outcome: "ready", value: "ready" });
  assert.equal(judge(res(200, { status: "Failed" }), spec).done && "failed", "failed");
  assert.equal(judge(res(200, { status: "Progressing" }), spec).done, false);
  assert.deepEqual(judge(res(404, {}), { gone: true }), { done: true, outcome: "gone" });
  assert.equal(judge(res(200, {}), { gone: true }).done, false);
});

test("poll waits through intermediate states, records them, and stops at the deadline", async () => {
  const states = ["Creating", "Creating", "Progressing", "Ready"];
  let clock = 0;
  const sleeps: number[] = [];
  const out = await poll(async () => res(200, { status: states.shift() }), { field: "status", until: ["Ready"] }, { intervalMs: 10_000, deadline: 1_000_000 }, { sleep: async (ms) => void (sleeps.push(ms), (clock += ms)), now: () => clock });
  assert.equal(out.verdict.done && out.verdict.outcome, "ready");
  assert.deepEqual(out.seen, ["Creating", "Progressing", "Ready"]);
  assert.equal(sleeps.length, 3);
  let t = 0;
  const timedOut = await poll(async () => res(200, { status: "Creating" }), { field: "status", until: ["Ready"] }, { intervalMs: 10_000, deadline: 25_000 }, { sleep: async (ms) => void (t += ms), now: () => t });
  assert.equal(timedOut.verdict.done, false);
});

test("poll stops on an unexpected HTTP error instead of waiting it out", async () => {
  await assert.rejects(poll(async () => res(403, { message: "no" }), { field: "status", until: ["Ready"] }, { intervalMs: 1, deadline: Date.now() + 60_000 }), /HTTP 403/);
});

test("saveFile writes owner-only, refuses overwrites and key folders", () => {
  const dir = mkdtempSync(join(tmpdir(), "save-"));
  const p = saveFile(join(dir, "kube", "config"), "apiVersion: v1");
  assert.equal(readFileSync(p, "utf8"), "apiVersion: v1");
  assert.equal(statSync(p).mode & 0o777, 0o600);
  assert.throws(() => saveFile(p, "x"), /already exists/);
  saveFile(p, "y", true);
  assert.equal(readFileSync(p, "utf8"), "y");
  assert.throws(() => saveFile(join(homedir(), ".ssh", "authorized_keys"), "x"), /Refusing/);
  assert.throws(() => saveFile(join(homedir(), ".zshrc"), "x"), /Refusing/);
  assert.throws(() => saveFile("relative/file", "x"), /absolute/);
  writeFileSync(join(dir, "keep"), "k");
  rmSync(dir, { recursive: true, force: true });
});

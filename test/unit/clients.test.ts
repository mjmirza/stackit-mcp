import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addToClaudeCode, fileClients, mergeEntry, serverEntry, writeClientConfig } from "../../src/setup/clients.js";

test("mergeEntry keeps every other server and setting", () => {
  const merged = mergeEntry({ theme: "dark", mcpServers: { other: { command: "x" } } }, serverEntry("1.2.3"));
  assert.deepEqual(merged, { theme: "dark", mcpServers: { other: { command: "x" }, stackit: { command: "npx", args: ["-y", "stackit-mcp@1.2.3"] } } });
  assert.deepEqual(mergeEntry([], serverEntry("1")), { mcpServers: { stackit: { command: "npx", args: ["-y", "stackit-mcp@1"] } } });
});

test("the app entry never carries a secret", () => {
  assert.equal(JSON.stringify(serverEntry()).includes("env"), false);
});

test("writeClientConfig backs up, merges, and refuses broken JSON and links", () => {
  const dir = mkdtempSync(join(tmpdir(), "clients-"));
  const target = { id: "cursor" as const, name: "Cursor", configPath: join(dir, "mcp.json"), restartHint: "" };
  writeFileSync(target.configPath, JSON.stringify({ mcpServers: { keep: { command: "k" } } }));
  const r = writeClientConfig(target, serverEntry("9.9.9"));
  const written = JSON.parse(readFileSync(target.configPath, "utf8"));
  assert.deepEqual(Object.keys(written.mcpServers).sort(), ["keep", "stackit"]);
  assert.equal(JSON.parse(readFileSync(r.backup!, "utf8")).mcpServers.keep.command, "k");
  writeFileSync(target.configPath, "{ broken");
  assert.throws(() => writeClientConfig(target), /not valid JSON\. .*Nothing was changed/);
  assert.equal(readFileSync(target.configPath, "utf8"), "{ broken", "a broken file is left untouched");
  const real = join(dir, "real.json");
  writeFileSync(real, "{}");
  const link = { ...target, configPath: join(dir, "link.json") };
  symlinkSync(real, link.configPath);
  assert.throws(() => writeClientConfig(link), /symbolic link/);
  const fresh = { ...target, configPath: join(dir, "new", "mcp.json") };
  mkdirSync(join(dir, "new"));
  assert.equal(writeClientConfig(fresh).backup, undefined);
  rmSync(dir, { recursive: true, force: true });
});

test("Claude Code is registered through its own CLI, replacing an older entry", async () => {
  const calls: string[] = [];
  const result = await addToClaudeCode(async (cmd, args) => (calls.push([cmd, ...args].join(" ")), ""), "1.0.0");
  assert.equal(result, "added");
  assert.deepEqual(calls, ["claude --version", "claude mcp remove -s user stackit", "claude mcp add -s user stackit -- npx -y stackit-mcp@1.0.0"]);
  assert.equal(await addToClaudeCode(async () => { throw new Error("ENOENT"); }), "not-installed");
});

test("client paths per platform", () => {
  const mac = fileClients("darwin", "/Users/u");
  assert.equal(mac[0].configPath, "/Users/u/Library/Application Support/Claude/claude_desktop_config.json");
  assert.match(fileClients("win32", "C:/Users/u", { APPDATA: "C:/AppData" })[0].configPath, /AppData.Claude.claude_desktop_config\.json$/);
  assert.equal(fileClients("linux", "/home/u")[0].configPath, "/home/u/.config/Claude/claude_desktop_config.json");
});

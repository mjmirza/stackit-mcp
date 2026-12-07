import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VERSION } from "../version.js";

export const SERVER_NAME = "stackit";

export interface ClientTarget {
  id: "claude-desktop" | "cursor" | "windsurf";
  name: string;
  configPath: string;
  restartHint: string;
}

/** Apps whose MCP config is a JSON file we can merge into. Claude Code is registered with its own CLI instead. */
export function fileClients(platform: NodeJS.Platform = process.platform, home: string = os.homedir(), env: NodeJS.ProcessEnv = process.env): ClientTarget[] {
  const desktop =
    platform === "darwin"
      ? path.join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json")
      : platform === "win32"
        ? path.join(env.APPDATA ?? path.join(home, "AppData", "Roaming"), "Claude", "claude_desktop_config.json")
        : path.join(home, ".config", "Claude", "claude_desktop_config.json");
  return [
    { id: "claude-desktop", name: "Claude Desktop", configPath: desktop, restartHint: "Quit Claude Desktop fully and open it again." },
    { id: "cursor", name: "Cursor", configPath: path.join(home, ".cursor", "mcp.json"), restartHint: "Restart Cursor." },
    { id: "windsurf", name: "Windsurf", configPath: path.join(home, ".codeium", "windsurf", "mcp_config.json"), restartHint: "Restart Windsurf." },
  ];
}

/** An app counts as installed when its config folder exists. */
export const isInstalled = (t: ClientTarget) => fs.existsSync(path.dirname(t.configPath));

/** Pinned to this version, so an app never silently jumps to a newer release. No secrets: sign-in lives in the STACKIT CLI. */
export function serverEntry(version = VERSION) {
  return { command: "npx", args: ["-y", `stackit-mcp@${version}`] };
}

/** Adds or replaces only our entry; every other key in the user's config is kept as it was. */
export function mergeEntry(existing: unknown, entry: ReturnType<typeof serverEntry>): Record<string, unknown> {
  const base = existing && typeof existing === "object" && !Array.isArray(existing) ? { ...(existing as Record<string, unknown>) } : {};
  const servers = base.mcpServers && typeof base.mcpServers === "object" && !Array.isArray(base.mcpServers) ? { ...(base.mcpServers as Record<string, unknown>) } : {};
  servers[SERVER_NAME] = entry;
  return { ...base, mcpServers: servers };
}

const lstatOrNull = (p: string): fs.Stats | null => {
  try {
    return fs.lstatSync(p);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
};

export const tilde = (p: string, home = os.homedir()) => (p.startsWith(home) ? `~${p.slice(home.length)}` : p);

/** Backs up the original, then writes atomically. Refuses links and invalid JSON instead of guessing. */
export function writeClientConfig(target: ClientTarget, entry = serverEntry()): { configPath: string; backup?: string } {
  const shown = tilde(target.configPath);
  const st = lstatOrNull(target.configPath);
  if (st?.isSymbolicLink()) throw new Error(`${shown} is a symbolic link. Refusing to follow it.`);
  if (st && !st.isFile()) throw new Error(`${shown} is not a regular file.`);
  let original: Buffer | undefined;
  let existing: unknown = {};
  if (st) {
    original = fs.readFileSync(target.configPath);
    if (original.toString("utf8").trim()) {
      try {
        existing = JSON.parse(original.toString("utf8"));
      } catch {
        throw new Error(`${shown} is not valid JSON. Fix or remove it, then run setup again. Nothing was changed.`);
      }
    }
  }
  const merged = mergeEntry(existing, entry);
  fs.mkdirSync(path.dirname(target.configPath), { recursive: true });
  let backup: string | undefined;
  if (original) {
    backup = `${target.configPath}.stackit-mcp.bak`;
    if (lstatOrNull(backup)?.isSymbolicLink()) throw new Error(`${tilde(backup)} is a symbolic link. Refusing to write through it.`);
    fs.writeFileSync(backup, original, { mode: 0o600 });
  }
  const tmp = `${target.configPath}.tmp-${randomBytes(6).toString("hex")}`;
  fs.writeFileSync(tmp, JSON.stringify(merged, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  fs.renameSync(tmp, target.configPath);
  return { configPath: target.configPath, backup };
}

type Run = (cmd: string, args: string[]) => Promise<string>;
const run: Run = (cmd, args) => new Promise((resolve, reject) => execFile(cmd, args, { timeout: 60_000 }, (err, out) => (err ? reject(err) : resolve(String(out)))));

/** Registers the server with Claude Code at user scope through its own CLI, the supported way. */
export async function addToClaudeCode(exec: Run = run, version = VERSION): Promise<"added" | "not-installed"> {
  try {
    await exec("claude", ["--version"]);
  } catch {
    return "not-installed";
  }
  // Remove first so a re-run updates the pinned version instead of failing on "already exists".
  await exec("claude", ["mcp", "remove", "-s", "user", SERVER_NAME]).catch(() => undefined);
  await exec("claude", ["mcp", "add", "-s", "user", SERVER_NAME, "--", "npx", "-y", `stackit-mcp@${version}`]);
  return "added";
}

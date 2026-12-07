import { spawnSync } from "node:child_process";
import { resolveTokenSource } from "../auth/token-source.js";
import { loadConfig } from "../config.js";
import { status } from "../tools/setup.js";
import { VERSION } from "../version.js";
import { findCli, installCli } from "./cli-install.js";
import { addToClaudeCode, fileClients, isInstalled, tilde, writeClientConfig } from "./clients.js";

const HELP = `stackit-mcp ${VERSION}

  npx stackit-mcp            start the MCP server (what your MCP client runs)
  npx stackit-mcp setup      install the STACKIT CLI if needed, sign in in your browser,
                             and connect Claude Desktop, Claude Code, Cursor and Windsurf
  npx stackit-mcp setup --no-apps   the same, without touching any app config
  npx stackit-mcp doctor     check the sign-in, region and project settings
`;

async function doctor(): Promise<number> {
  let tokens = resolveTokenSource();
  const s = await status({ tokens: () => tokens, resetTokens: () => (tokens = resolveTokenSource()), config: loadConfig(), env: process.env });
  for (const [k, v] of Object.entries(s)) console.log(`${k.padEnd(16)} ${typeof v === "string" ? v : JSON.stringify(v)}`);
  return s.signed_in ? 0 : 1;
}

async function setup(args: string[]): Promise<number> {
  if (process.env.STACKIT_SERVICE_ACCOUNT_KEY_PATH || process.env.STACKIT_SERVICE_ACCOUNT_KEY) {
    console.log("STACKIT_SERVICE_ACCOUNT_KEY_PATH is set, so no browser login is needed. Checking it now.");
    return doctor();
  }
  let cli = await findCli();
  if (!cli) {
    console.log("Installing the STACKIT CLI (checksum-verified)...");
    const r = await installCli();
    cli = r.path;
    console.log(`Installed STACKIT CLI ${r.version} at ${r.path}`);
  }
  const already = spawnSync(cli, ["auth", "get-access-token"], { stdio: "ignore" }).status === 0;
  if (already) console.log("Already signed in to STACKIT. Skipping the browser step.");
  else {
    console.log("Opening the STACKIT sign-in in your browser...");
    const login = spawnSync(cli, ["auth", "login"], { stdio: "inherit" });
    if (login.status !== 0) {
      console.error("The STACKIT login did not complete.");
      return 1;
    }
  }
  console.log("");
  if (!args.includes("--no-apps")) await connectApps();
  return doctor();
}

/** Connects every installed app, without asking: the whole point is that a beginner has nothing to edit. */
export async function connectApps(): Promise<void> {
  console.log("Connecting your apps...");
  const code = await addToClaudeCode().catch((e: Error) => `failed: ${e.message}`);
  if (code === "added") console.log("  Claude Code     connected. In Claude Code, run /mcp to see it.");
  else if (code !== "not-installed") console.log(`  Claude Code     ${code}`);
  for (const target of fileClients()) {
    if (!isInstalled(target)) continue;
    try {
      const r = writeClientConfig(target);
      console.log(`  ${target.name.padEnd(15)} connected in ${tilde(r.configPath)}${r.backup ? ` (backup: ${tilde(r.backup)})` : ""}. ${target.restartHint}`);
    } catch (e) {
      console.log(`  ${target.name.padEnd(15)} not changed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  console.log("");
}

export async function runCli(command: string, _args: string[]): Promise<number> {
  try {
    if (command === "setup") return await setup(_args);
    if (command === "doctor") return await doctor();
    console.log(HELP);
    return command === "help" || command === "--help" || command === "-h" ? 0 : 1;
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    return 1;
  }
}

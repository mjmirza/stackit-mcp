import { spawnSync } from "node:child_process";
import { resolveTokenSource } from "../auth/token-source.js";
import { loadConfig } from "../config.js";
import { status } from "../tools/setup.js";
import { VERSION } from "../version.js";
import { findCli, installCli } from "./cli-install.js";

const HELP = `stackit-mcp ${VERSION}

  npx stackit-mcp            start the MCP server (what your MCP client runs)
  npx stackit-mcp setup      install the STACKIT CLI if needed and sign in in your browser
  npx stackit-mcp doctor     check the sign-in, region and project settings
`;

async function doctor(): Promise<number> {
  let tokens = resolveTokenSource();
  const s = await status({ tokens: () => tokens, resetTokens: () => (tokens = resolveTokenSource()), config: loadConfig(), env: process.env });
  for (const [k, v] of Object.entries(s)) console.log(`${k.padEnd(16)} ${typeof v === "string" ? v : JSON.stringify(v)}`);
  return s.signed_in ? 0 : 1;
}

async function setup(): Promise<number> {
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
  console.log("Opening the STACKIT sign-in in your browser...");
  const login = spawnSync(cli, ["auth", "login"], { stdio: "inherit" });
  if (login.status !== 0) {
    console.error("The STACKIT login did not complete.");
    return 1;
  }
  console.log("");
  return doctor();
}

export async function runCli(command: string, _args: string[]): Promise<number> {
  try {
    if (command === "setup") return await setup();
    if (command === "doctor") return await doctor();
    console.log(HELP);
    return command === "help" || command === "--help" || command === "-h" ? 0 : 1;
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    return 1;
  }
}

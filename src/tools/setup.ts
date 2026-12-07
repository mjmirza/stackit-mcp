import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TokenSource } from "../auth/token-source.js";
import type { Config } from "../config.js";
import { findCli, installCli } from "../setup/cli-install.js";
import { startLogin } from "../setup/login.js";

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] });

export interface SetupDeps {
  tokens: () => TokenSource;
  resetTokens: () => void;
  config: Config;
  env: NodeJS.ProcessEnv;
}

export async function status(deps: SetupDeps) {
  const usingKey = Boolean(deps.env.STACKIT_SERVICE_ACCOUNT_KEY_PATH || deps.env.STACKIT_SERVICE_ACCOUNT_KEY);
  const cli = usingKey ? undefined : await findCli({ env: deps.env });
  let signedIn = false;
  let problem: string | undefined;
  try {
    await deps.tokens().token();
    signedIn = true;
  } catch (e) {
    problem = e instanceof Error ? e.message : String(e);
  }
  return {
    sign_in: usingKey ? "service account key" : "STACKIT CLI login",
    ...(usingKey ? {} : { cli: cli ?? "not installed", profile: deps.env.STACKIT_CLI_PROFILE ?? "default" }),
    signed_in: signedIn,
    region: deps.config.region,
    default_project: deps.config.projectId ?? "none (pass projectId per call, or set STACKIT_PROJECT_ID)",
    project_lock: deps.config.allowedProjects ?? "off",
    ...(problem ? { problem } : {}),
  };
}

export function registerSetupTool(server: McpServer, deps: SetupDeps): void {
  server.registerTool(
    "stackit_setup",
    {
      title: "Set up STACKIT sign-in",
      description:
        "Check or complete STACKIT sign-in. action 'status' shows who is signed in. action 'login' installs the official STACKIT CLI if it is missing (checksum-verified, into the user's home folder) and opens the browser sign-in. Use this first whenever a STACKIT tool reports that nobody is signed in.",
      inputSchema: { action: z.enum(["status", "login"]).default("status") },
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async ({ action }) => {
      if (action === "status") return text(await status(deps));
      if (deps.env.STACKIT_SERVICE_ACCOUNT_KEY_PATH || deps.env.STACKIT_SERVICE_ACCOUNT_KEY)
        return text("This server signs in with a service account key (STACKIT_SERVICE_ACCOUNT_KEY_PATH), so no browser login is needed. Remove that variable to use your own STACKIT login instead.");
      let cli = await findCli({ env: deps.env });
      let installed: string | undefined;
      if (!cli) {
        try {
          const r = await installCli();
          cli = r.path;
          installed = `Installed STACKIT CLI ${r.version} at ${r.path} (sha256 verified against STACKIT's release checksums).`;
        } catch (e) {
          return { ...text(`Could not install the STACKIT CLI: ${e instanceof Error ? e.message : String(e)}`), isError: true };
        }
      }
      const started = await startLogin(cli, deps.env);
      deps.resetTokens();
      if (started.finished && started.exitCode !== 0)
        return { ...text({ installed, error: "The STACKIT CLI login did not start.", output: started.output.slice(-800) }), isError: true };
      return text({
        ...(installed ? { installed } : {}),
        next_step: started.finished
          ? "Signed in. Call stackit_setup with action 'status' to confirm."
          : "A browser window opened with the STACKIT sign-in. Ask the user to sign in there, then call stackit_setup with action 'status' to confirm.",
        ...(started.url ? { sign_in_url: started.url } : {}),
        session: "The CLI keeps you signed in for 12 hours by default and refreshes tokens itself.",
      });
    },
  );
}

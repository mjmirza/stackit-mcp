import { execFile } from "node:child_process";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Config } from "../config.js";
import { findCli } from "../setup/cli-install.js";
import { checkConfirmToken, issueConfirmToken } from "./confirm.js";

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] });
const fail = (message: string) => ({ ...text(message), isError: true });

const READ_VERBS = new Set(["list", "describe", "get", "plans", "versions"]);
const WRITE_VERBS = new Set(["create", "delete", "update", "enable", "disable", "restore", "attach", "detach", "add", "remove", "set", "unset", "start", "stop", "reboot", "rescue", "unrescue", "resize", "trigger", "clone", "reset-password", "start-rotation", "complete-rotation", "login", "generate-payload", "schedule", "wakeup", "hibernate", "maintenance", "reconcile"]);

/** The command's verb: the first known verb before any flag. An argument named "list" after "delete" stays an argument. */
export function verbOf(args: string[]): string | undefined {
  const firstFlag = args.findIndex((a) => a.startsWith("-"));
  const words = firstFlag < 0 ? args : args.slice(0, firstFlag);
  return words.find((w) => READ_VERBS.has(w) || WRITE_VERBS.has(w));
}
/** Sign-in, local CLI settings and raw HTTP have their own safer tools, so the CLI tool refuses them. */
const BLOCKED_GROUPS = new Set(["auth", "config", "curl"]);
const PROJECT_FLAGS = ["--project-id", "-p"];

export type CliPlan = { kind: "refused"; reason: string } | { kind: "read" | "write"; args: string[] };

/** Decides whether a CLI command reads or changes something, and adds project and output flags. */
export function planCli(args: string[], config: Pick<Config, "projectId" | "allowedProjects">): CliPlan {
  const words = args.filter((a) => !a.startsWith("-"));
  if (!words.length) return { kind: "refused", reason: "Give a STACKIT CLI command, e.g. [\"ske\", \"cluster\", \"list\"]." };
  if (BLOCKED_GROUPS.has(words[0])) return { kind: "refused", reason: `"stackit ${words[0]}" is not available here. Use stackit_setup for sign-in and stackit_call for raw API calls.` };
  if (args.some((a) => a === "-y" || a === "--assume-yes")) return { kind: "refused", reason: "Do not pass -y. Changes are confirmed through the preview step instead." };
  const flagIndex = args.findIndex((a) => PROJECT_FLAGS.includes(a) || a.startsWith("--project-id="));
  const given = flagIndex < 0 ? undefined : args[flagIndex].includes("=") ? args[flagIndex].split("=")[1] : args[flagIndex + 1];
  const out = [...args];
  if (!given && config.projectId) out.push("--project-id", config.projectId);
  const project = given ?? config.projectId;
  if (config.allowedProjects?.length && (!project || !config.allowedProjects.includes(project)))
    return { kind: "refused", reason: `Project ${project ?? "(CLI default)"} is outside STACKIT_ALLOWED_PROJECTS. Pass --project-id with an allowed project.` };
  const verb = verbOf(args);
  // An unknown verb is treated as a change, so it always needs a preview.
  const read = verb !== undefined && READ_VERBS.has(verb);
  if (read && !args.some((a) => a === "-o" || a === "--output-format" || a.startsWith("--output-format="))) out.push("--output-format", "json");
  return { kind: read ? "read" : "write", args: out };
}

type Run = (cli: string, args: string[], env: NodeJS.ProcessEnv) => Promise<{ code: number; stdout: string; stderr: string }>;
const run: Run = (cli, args, env) =>
  new Promise((resolve) =>
    execFile(cli, args, { env, timeout: 600_000, maxBuffer: 8 << 20 }, (err, stdout, stderr) =>
      resolve({ code: err ? Number((err as { code?: number }).code ?? 1) || 1 : 0, stdout: String(stdout), stderr: String(stderr) }),
    ),
  );

export function registerCliTool(server: McpServer, deps: { config: Config; env: NodeJS.ProcessEnv; run?: Run }): void {
  server.registerTool(
    "stackit_cli",
    {
      title: "Run a STACKIT CLI command",
      description:
        "Runs the official STACKIT CLI for things only the CLI does, e.g. [\"ske\",\"kubeconfig\",\"create\",\"my-cluster\",\"--login\"] (a kubeconfig without stored credentials). list/describe run directly; anything else returns a preview and a confirm_token first. Pass the command as an array of words without the leading 'stackit'.",
      inputSchema: {
        args: z.array(z.string()).min(1).describe("e.g. [\"server\", \"list\"]"),
        confirm: z.boolean().optional(),
        confirm_token: z.string().optional(),
      },
      annotations: { destructiveHint: true, openWorldHint: true },
    },
    async ({ args, confirm, confirm_token }) => {
      const plan = planCli(args, deps.config);
      if (plan.kind === "refused") return fail(plan.reason);
      const cli = await findCli({ env: deps.env });
      if (!cli) return fail("The STACKIT CLI is not installed. Call stackit_setup with action 'login' first.");
      const fingerprint = { tool: "stackit_cli", args: plan.args };
      if (plan.kind === "write") {
        if (confirm !== true)
          return text({ preview: true, command: `stackit ${plan.args.join(" ")}`, note: "This command may change your STACKIT account or create a billed resource. Nothing was run. Confirm with the user, then call again with confirm: true and the confirm_token.", confirm_token: issueConfirmToken(fingerprint) });
        const refused = checkConfirmToken(confirm_token, fingerprint);
        if (refused) return fail(refused);
      }
      const r = await (deps.run ?? run)(cli, plan.kind === "write" ? [...plan.args, "--assume-yes"] : plan.args, deps.env);
      let output: unknown = r.stdout.trim();
      try {
        output = JSON.parse(r.stdout);
      } catch {
        /* plain text output */
      }
      const out = { command: `stackit ${plan.args.join(" ")}`, exit_code: r.code, output, ...(r.stderr.trim() ? { stderr: r.stderr.trim().slice(-2000) } : {}) };
      return r.code === 0 ? text(out) : { ...text(out), isError: true };
    },
  );
}

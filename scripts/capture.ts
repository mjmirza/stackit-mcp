// Runs every user-facing step for real and saves its output for the README screenshots.
// Usage: npm run build && npx tsx scripts/capture.ts   (needs a signed-in STACKIT CLI)
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const OUT = "docs/screenshots/raw";
mkdirSync(OUT, { recursive: true });

/** Hides account-identifying values. Every screenshot is real output with only these values masked. */
export function redact(s: string): string {
  return s
    .replace(/[A-Za-z0-9._%+-]+(@|%40)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gi, (_m, at: string) => (at === "@" ? "you@example.com" : "you%40example.com"))
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, (m) => (m.startsWith("00000000-0000-4000-8000") ? m : "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"))
    .replace(/"name": "n8n"/g, '"name": "my-organization"')
    .replace(/"containerId": "[^"]+"/g, '"containerId": "my-organization-xxxxxx"')
    .replace(/"containerParentId": "[^"]+"/g, '"containerParentId": "my-organization-xxxxxx"')
    .replace(/'n8n \[/g, "'my-organization [");
}

const save = (name: string, title: string, command: string, body: string) => {
  writeFileSync(join(OUT, `${name}.json`), JSON.stringify({ title, command, output: redact(body).trimEnd() }, null, 1));
  console.log("captured", name);
};

const sh = (args: string[], env: NodeJS.ProcessEnv = process.env) => {
  try {
    return execFileSync(process.execPath, args, { env, encoding: "utf8" });
  } catch (e) {
    return String((e as { stdout?: string }).stdout ?? "") + String((e as { stderr?: string }).stderr ?? "");
  }
};

save("01-setup", "One command sets everything up", "npx stackit-mcp setup", sh(["dist/index.js", "setup", "--no-apps"]));
save("02-doctor", "Check that everything works", "npx stackit-mcp doctor", sh(["dist/index.js", "doctor"]));
const fresh = join(tmpdir(), `stackit-fresh-${Date.now()}`);
mkdirSync(fresh, { recursive: true });
save("03-doctor-fresh", "A brand-new computer gets told exactly what to do", "npx stackit-mcp doctor   # no CLI, never signed in", sh(["dist/index.js", "doctor"], { HOME: fresh, PATH: "/usr/bin:/bin" }));

const client = new Client({ name: "capture", version: "0" });
await client.connect(new StdioClientTransport({ command: "node", args: ["dist/index.js"], env: { ...process.env } as Record<string, string> }));
const call = async (name: string, args: Record<string, unknown>) => ((await client.callTool({ name, arguments: args })) as { content: { text: string }[] }).content[0].text;

const tools = (await client.listTools()).tools;
save("04-tools", `${tools.length} tools your assistant can use`, "tools/list", tools.map((t) => `${t.name.padEnd(46)} ${(t.title ?? "").slice(0, 70)}`).join("\n"));
save("05-search", "Find any of the 1,076 STACKIT operations in plain words", 'stackit_search_operations { query: "create postgres instance" }', await call("stackit_search_operations", { query: "create postgres instance", limit: 6 }));
save("06-price", "Live prices before you create anything", 'stackit_price { query: "postgresql flex 2.4 single" }', await call("stackit_price", { query: "postgresql flex 2.4 single", limit: 2 }));
save("07-read", "Real answers from your STACKIT account", 'stackit_call { operation_id: "resource-manager.listorganizations" }', await call("stackit_call", { operation_id: "resource-manager.listorganizations", query: { member: process.env.STACKIT_MEMBER ?? "" } }));
save("08-preview", "Nothing changes without your yes: a delete returns a preview", 'stackit_delete_kubernetes_cluster { clusterName: "demo", projectId: "..." }', await call("stackit_delete_kubernetes_cluster", { clusterName: "demo", projectId: "00000000-0000-4000-8000-00000000dead" }));
save("09-cli", "CLI-only features through the official STACKIT CLI", 'stackit_cli { args: ["project", "list"] }', await call("stackit_cli", { args: ["project", "list"] }));
await client.close();

const reports = readdirSync("test/live/reports").filter((f) => f.startsWith("sweep-")).sort();
const rows = JSON.parse(readFileSync(join("test/live/reports", reports[reports.length - 1]), "utf8")) as { outcome: string; status?: number }[];
const count = (k: string) => rows.filter((r) => r.outcome === k).length;
const byStatus = rows.reduce<Record<string, number>>((a, r) => ((a[String(r.status ?? r.outcome)] = (a[String(r.status ?? r.outcome)] ?? 0) + 1), a), {});
save("10-sweep", "Every operation checked against the real STACKIT API", "npm run test:live", `operations   ${rows.length}\nreached      ${count("reached")}\nskipped      ${count("skipped")}   (writes that could create something real)\nserver error ${count("server-error")}\nunreachable  ${count("unreachable")}\ncreated by accident ${count("unexpected-success")}\n\nby HTTP status ${JSON.stringify(byStatus)}\nreport ${reports[reports.length - 1]}`);
const unitFiles = readdirSync("test/unit").filter((f) => f.endsWith(".test.ts")).map((f) => join("test/unit", f));
const tests = execFileSync("npx", ["tsx", "--test", ...unitFiles], { encoding: "utf8" }).split("\n").filter((l) => /^ℹ (tests|pass|fail)/.test(l)).join("\n");
save("11-tests", "Automated tests", "npm test", tests);

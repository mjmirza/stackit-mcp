// Calls every preferred STACKIT operation with made-up ids, so nothing is created. Proves host, path, region and sign-in.
// Usage: npx tsx test/live/sweep.ts [--service ske] [--concurrency 6]
import { mkdirSync, writeFileSync } from "node:fs";
import { callOperation, CallError, REGION_PARAM } from "../../src/api/client.js";
import { resolveTokenSource } from "../../src/auth/token-source.js";
import { OPERATIONS } from "../../src/tools/catalog.js";
import type { Operation } from "../../src/spec/types.js";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const FAKE = "00000000-0000-4000-8000-00000000dead";
const tokens = resolveTokenSource();
const deps = { tokens, region: process.env.STACKIT_REGION ?? "eu01" };

type Outcome = "reached" | "unexpected-success" | "server-error" | "unreachable" | "skipped";
interface Row { id: string; method: string; outcome: Outcome; status?: number; detail?: string }

function classify(op: Operation, status: number): Outcome {
  if (status >= 500) return "server-error";
  if (op.write && status < 300) return "unexpected-success";
  return "reached";
}

async function probe(op: Operation): Promise<Row> {
  const pathParams = Object.fromEntries(op.params.filter((p) => p.in === "path" && !REGION_PARAM.test(p.name)).map((p) => [p.name, FAKE]));
  // A write with no id in its address could create something real (e.g. POST /v2/projects). Those wait for the lifecycle pass.
  if (op.write && Object.keys(pathParams).length === 0) return { id: op.id, method: op.method, outcome: "skipped", detail: "write without an id in the path" };
  try {
    const r = await callOperation(op, { pathParams, body: op.write && op.method !== "delete" ? {} : undefined }, { ...deps, timeoutMs: 30_000 });
    const msg = typeof r.body === "object" && r.body ? JSON.stringify(r.body).slice(0, 160) : String(r.body ?? "").slice(0, 160);
    return { id: op.id, method: op.method, outcome: classify(op, r.status), status: r.status, detail: msg };
  } catch (e) {
    return { id: op.id, method: op.method, outcome: "unreachable", detail: e instanceof CallError || e instanceof Error ? e.message.slice(0, 200) : String(e) };
  }
}

const only = arg("service");
const queue = OPERATIONS.filter((o) => o.preferred && (!only || o.service === only));
const concurrency = Number(arg("concurrency") ?? 6);
const rows: Row[] = [];
let next = 0;
// A fixed pool of workers; each takes the next operation when it finishes one.
const worker = async (): Promise<void> => {
  const op = queue[next++];
  if (!op) return;
  rows.push(await probe(op));
  if (rows.length % 100 === 0) console.error(`  ${rows.length}/${queue.length}`);
  return worker();
};
await Promise.all(Array.from({ length: concurrency }, worker));

const count = (o: Outcome) => rows.filter((r) => r.outcome === o).length;
const byStatus = rows.reduce<Record<string, number>>((acc, r) => ((acc[String(r.status ?? r.outcome)] = (acc[String(r.status ?? r.outcome)] ?? 0) + 1), acc), {});
mkdirSync("test/live/reports", { recursive: true });
const file = `test/live/reports/sweep-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
writeFileSync(file, JSON.stringify(rows.sort((a, b) => a.id.localeCompare(b.id)), null, 1));
console.log(`operations=${rows.length} reached=${count("reached")} skipped=${count("skipped")} server-error=${count("server-error")} unreachable=${count("unreachable")} unexpected-success=${count("unexpected-success")}`);
console.log("by status:", JSON.stringify(byStatus));
console.log("report:", file);
for (const r of rows.filter((x) => ["server-error", "unreachable", "unexpected-success"].includes(x.outcome)).slice(0, 25)) console.log(" ", r.outcome, r.status ?? "", r.id, r.detail ?? "");

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { callOperation, CallError, type CallDeps, type CallResult } from "../api/client.js";
import { AuthError } from "../auth/token-source.js";
import { getOperation } from "./catalog.js";

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] });
const fail = (message: string) => ({ ...text(message), isError: true });

/** Reads "status.aggregated" style paths out of a JSON answer. */
export function readField(body: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((cur, key) => (cur && typeof cur === "object" ? (cur as Record<string, unknown>)[key] : undefined), body);
}

export interface WaitSpec {
  field?: string;
  until?: string[];
  failOn?: string[];
  gone?: boolean;
}

export type WaitVerdict = { done: true; outcome: "ready" | "gone" | "failed"; value?: unknown } | { done: false; value?: unknown };

export function judge(r: CallResult, spec: WaitSpec): WaitVerdict {
  if (spec.gone) return r.status === 404 || r.status === 410 ? { done: true, outcome: "gone" } : { done: false };
  const value = spec.field ? readField(r.body, spec.field) : undefined;
  const v = String(value ?? "").toLowerCase();
  if (spec.failOn?.some((f) => f.toLowerCase() === v)) return { done: true, outcome: "failed", value };
  if (spec.until?.some((u) => u.toLowerCase() === v)) return { done: true, outcome: "ready", value };
  return { done: false, value };
}

export interface PollDeps {
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** Each poll depends on the previous answer, so this recurses instead of looping. */
export async function poll(
  check: () => Promise<CallResult>,
  spec: WaitSpec,
  opts: { intervalMs: number; deadline: number },
  deps: PollDeps = {},
  seen: unknown[] = [],
): Promise<{ verdict: WaitVerdict; polls: number; seen: unknown[] }> {
  const now = deps.now ?? Date.now;
  const r = await check();
  if (r.status >= 400 && !(spec.gone && (r.status === 404 || r.status === 410)))
    throw new CallError(`STACKIT answered HTTP ${r.status} while waiting: ${JSON.stringify(r.body).slice(0, 300)}`);
  const verdict = judge(r, spec);
  const trail = verdict.value !== undefined && seen[seen.length - 1] !== verdict.value ? [...seen, verdict.value] : seen;
  if (verdict.done || now() + opts.intervalMs > opts.deadline) return { verdict, polls: trail.length || 1, seen: trail };
  await (deps.sleep ?? ((ms) => new Promise((res) => setTimeout(res, ms))))(opts.intervalMs);
  return poll(check, spec, opts, deps, trail);
}

export function registerWaitTool(server: McpServer, deps: (signal?: AbortSignal) => CallDeps): void {
  server.registerTool(
    "stackit_wait_for",
    {
      title: "Wait until a STACKIT resource is ready or gone",
      description:
        "Polls a read operation until a field reaches a state, e.g. an SKE cluster's status.aggregated becomes STATE_HEALTHY, a database's status becomes Ready, or the resource is gone after a delete. Use it after creating or deleting anything slow.",
      inputSchema: {
        operation_id: z.string().describe("A read (GET) operation id, e.g. ske.getcluster"),
        path_params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
        field: z.string().optional().describe("Dotted path of the state field, e.g. status.aggregated or status"),
        until: z.array(z.string()).optional().describe("States that mean done, e.g. [\"STATE_HEALTHY\"]"),
        fail_on: z.array(z.string()).optional().describe("States that mean it failed, e.g. [\"STATE_ERROR\", \"Failed\"]"),
        gone: z.boolean().optional().describe("Wait until the resource returns 404 (after a delete)"),
        timeout_seconds: z.number().int().min(10).max(1800).optional().describe("Default 600"),
        interval_seconds: z.number().int().min(2).max(120).optional().describe("Default 10"),
        region: z.string().optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ operation_id, path_params, field, until, fail_on, gone, timeout_seconds, interval_seconds, region }, extra) => {
      const op = getOperation(operation_id);
      if (!op) return fail(`Unknown operation "${operation_id}".`);
      if (op.write) return fail("stackit_wait_for only polls read operations.");
      if (!gone && (!field || !until?.length)) return fail("Give field and until, or gone: true.");
      const d = { ...deps(extra.signal), ...(region ? { region } : {}) };
      const started = Date.now();
      try {
        const { verdict, polls, seen } = await poll(
          () => callOperation(op, { pathParams: path_params }, d),
          { field, until, failOn: fail_on, gone },
          { intervalMs: (interval_seconds ?? 10) * 1000, deadline: started + (timeout_seconds ?? 600) * 1000 },
        );
        const out = { outcome: verdict.done ? verdict.outcome : "timed-out", value: verdict.value, states_seen: seen, polls, seconds: Math.round((Date.now() - started) / 1000) };
        return verdict.done && verdict.outcome !== "failed" ? text(out) : { ...text(out), isError: true };
      } catch (e) {
        if (e instanceof CallError || e instanceof AuthError) return fail(e.message);
        return fail(`Waiting failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  );
}

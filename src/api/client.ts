import type { Operation } from "../spec/types.js";
import type { TokenSource } from "../auth/token-source.js";

export class CallError extends Error {}

export type Scalar = string | number | boolean;

export interface CallInput {
  pathParams?: Record<string, string | number>;
  query?: Record<string, Scalar | Scalar[]>;
  body?: unknown;
}

export interface CallDeps {
  tokens: TokenSource;
  /** Default region for "{region}", e.g. "eu01". */
  region: string;
  /** Default project for "{projectId}" when the caller leaves it out. */
  projectId?: string;
  /** When set, calls naming any other project are refused before anything is sent. */
  allowedProjects?: string[];
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface CallResult {
  status: number;
  url: string;
  method: string;
  body: unknown;
  requestId?: string;
  truncated?: boolean;
  attempts: number;
}

const MAX_BODY_CHARS = 200_000;
const RETRYABLE = new Set([429, 502, 503, 504]);
const PROJECT_PARAM = /^(projectId|project_id|consumerProjectId)$/;
/** STACKIT specs name the region path parameter either "region" or "regionId". */
export const REGION_PARAM = /^region(Id)?$/;

/** Fills defaults for region and project, then checks every path parameter is present. */
export function resolvePathParams(op: Operation, deps: Pick<CallDeps, "region" | "projectId">, given: CallInput["pathParams"] = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of op.params.filter((x) => x.in === "path")) {
    let v = given[p.name];
    if (v === undefined && REGION_PARAM.test(p.name)) v = deps.region;
    if (v === undefined && p.name === "projectId" && deps.projectId) v = deps.projectId;
    if (v === undefined || String(v) === "") throw new CallError(`Missing path parameter "${p.name}" for ${op.id}.`);
    out[p.name] = String(v);
  }
  return out;
}

export function buildUrl(op: Operation, deps: Pick<CallDeps, "region" | "projectId">, input: CallInput = {}): URL {
  const pp = resolvePathParams(op, deps, input.pathParams);
  if (!/^[a-z]{2}\d{2}$/.test(deps.region)) throw new CallError(`Region "${deps.region}" is not a STACKIT region like eu01.`);
  const host = op.server.replace("{region}", op.regionalHost ? `${deps.region}.` : "");
  const path = op.path.replace(/\{([^}]+)\}/g, (_, name: string) => {
    const v = pp[name];
    // A value is one path segment, never a way to climb to another endpoint.
    if (v === "." || v === "..") throw new CallError(`Path parameter "${name}" cannot be "${v}".`);
    return encodeURIComponent(v);
  });
  const url = new URL(host + path);
  for (const [k, v] of Object.entries(input.query ?? {})) {
    if (v === undefined || v === null) continue;
    for (const item of Array.isArray(v) ? v : [v]) url.searchParams.append(k, String(item));
  }
  return url;
}

/** The project ids a call names in its address. Resource-manager uses "{id}"/"{containerId}" for projects. */
export function projectsOf(op: Operation, deps: Pick<CallDeps, "region" | "projectId">, input: CallInput): string[] {
  const pp = resolvePathParams(op, deps, input.pathParams);
  if (op.service === "resource-manager") return /^\/v\d+\/projects\/\{/.test(op.path) ? Object.values(pp) : [];
  return Object.entries(pp).filter(([k]) => PROJECT_PARAM.test(k)).map(([, v]) => v);
}

export function checkProjectLock(op: Operation, deps: CallDeps, input: CallInput): void {
  if (!deps.allowedProjects?.length) return;
  for (const id of projectsOf(op, deps, input))
    if (!deps.allowedProjects.includes(id)) throw new CallError(`Project ${id} is outside STACKIT_ALLOWED_PROJECTS. Nothing was sent.`);
}

const backoff = (attempt: number) => Math.min(8_000, 500 * 2 ** attempt) * (0.5 + Math.random() / 2);

async function readResult(res: Response, url: URL, op: Operation, attempt: number): Promise<CallResult> {
  const text = await res.text();
  let parsed: unknown = text;
  if (text && /json/i.test(res.headers.get("content-type") ?? "")) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  const truncated = text.length > MAX_BODY_CHARS;
  return {
    status: res.status,
    url: url.toString(),
    method: op.method.toUpperCase(),
    body: truncated ? `${text.slice(0, MAX_BODY_CHARS)}... [truncated, ${text.length} chars]` : parsed === "" ? null : parsed,
    requestId: res.headers.get("x-request-id") ?? res.headers.get("x-trace-id") ?? undefined,
    ...(truncated ? { truncated } : {}),
    attempts: attempt,
  };
}

/** One attempt. On a retryable failure it waits and calls itself, up to maxAttempts. */
async function attemptCall(op: Operation, url: URL, input: CallInput, deps: CallDeps, attempt: number, maxAttempts: number): Promise<CallResult> {
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const token = await deps.tokens.token(deps.signal);
  const headers: Record<string, string> = { authorization: `Bearer ${token}`, accept: "application/json" };
  let body: string | undefined;
  if (input.body !== undefined) {
    headers["content-type"] = "application/json";
    body = typeof input.body === "string" ? input.body : JSON.stringify(input.body);
  }
  const timeout = AbortSignal.timeout(deps.timeoutMs ?? 60_000);
  const signal = deps.signal ? AbortSignal.any([deps.signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await (deps.fetchImpl ?? fetch)(url, { method: op.method.toUpperCase(), headers, body, signal });
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    if (op.write) throw new CallError(`The ${op.method.toUpperCase()} to STACKIT failed in transit (${why}). It may still have been applied, so check before sending it again.`);
    if (deps.signal?.aborted || attempt >= maxAttempts) throw new CallError(`STACKIT could not be reached after ${attempt} attempt(s): ${why}`);
    await sleep(backoff(attempt));
    return attemptCall(op, url, input, deps, attempt + 1, maxAttempts);
  }
  if (RETRYABLE.has(res.status) && attempt < maxAttempts) {
    await res.body?.cancel();
    const after = Number(res.headers.get("retry-after"));
    await sleep(Number.isFinite(after) && after > 0 ? Math.min(after * 1000, 30_000) : backoff(attempt));
    return attemptCall(op, url, input, deps, attempt + 1, maxAttempts);
  }
  return readResult(res, url, op, attempt);
}

export async function callOperation(op: Operation, input: CallInput, deps: CallDeps): Promise<CallResult> {
  checkProjectLock(op, deps, input);
  const url = buildUrl(op, deps, input);
  // Writes are sent once. A retried POST could create a second, billed resource.
  return attemptCall(op, url, input, deps, 1, op.write ? 1 : 3);
}

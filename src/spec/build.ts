import { deref } from "./deref.js";
import type { HttpMethod, Operation, OperationIndex, OperationParam } from "./types.js";

const METHODS: HttpMethod[] = ["get", "post", "put", "patch", "delete"];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

export interface SpecDoc {
  servers?: { url: string; variables?: Record<string, { default?: string }> }[];
  paths?: Record<string, Obj>;
}

export interface SpecFile {
  fileName: string;
  doc: SpecDoc;
}

/** File names are "<service>_<version>_<name>.json", e.g. "postgres-flex_v3_postgres-flex.json". */
export function parseFileName(fileName: string): { service: string; version: string } | undefined {
  const m = /^([a-z0-9-]+)_(v\d+[a-z0-9]*)_[a-z0-9-]+\.json$/.exec(fileName);
  return m ? { service: m[1], version: m[2] } : undefined;
}

export function maturityOf(version: string): Operation["maturity"] {
  if (/alpha/.test(version)) return "alpha";
  if (/beta/.test(version)) return "beta";
  return "stable";
}

const RANK = { stable: 3, beta: 2, alpha: 1 } as const;

/** Ordering key: maturity first, then major number, then the pre-release number. Higher is preferred. */
export function versionRank(version: string): [number, number, number] {
  const m = /^v(\d+)(?:[a-z]+(\d*))?$/.exec(version);
  return [RANK[maturityOf(version)], m ? Number(m[1]) : 0, m && m[2] ? Number(m[2]) : 0];
}

export function preferredVersion(versions: string[]): string | undefined {
  return [...versions].sort((a, b) => {
    const [x, y] = [versionRank(a), versionRank(b)];
    return y[0] - x[0] || y[1] - x[1] || y[2] - x[2] || a.localeCompare(b);
  })[0];
}

const EXAMPLE_KEYS = new Set(["example", "examples", "x-example", "x-examples"]);

/** Drops spec example values: they are placeholders (fake keys, dummy URLs) an agent could copy into a real call. */
export function stripExamples(v: unknown, fieldNames = false): unknown {
  if (Array.isArray(v)) return v.map((x) => stripExamples(x));
  if (!isObj(v)) return v;
  return Object.fromEntries(
    Object.entries(v)
      // Under "properties" the keys are field names, so a field called "example" is kept.
      .filter(([k]) => fieldNames || !EXAMPLE_KEYS.has(k))
      .map(([k, val]) => [k, stripExamples(val, !fieldNames && (k === "properties" || k === "patternProperties"))]),
  );
}

function slug(s: string): string {
  return s.replace(/[{}]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "").toLowerCase();
}

function toParam(raw: unknown, doc: SpecDoc): OperationParam | undefined {
  const p = stripExamples(deref(raw, doc)) as Partial<OperationParam>;
  if (!isObj(p) || !p.name || !p.in) return undefined;
  return { name: p.name, in: p.in, required: Boolean(p.required || p.in === "path"), description: p.description, schema: p.schema };
}

function toBody(raw: unknown, doc: SpecDoc): Operation["body"] {
  if (raw === undefined) return undefined;
  const rb = stripExamples(deref(raw, doc)) as { required?: boolean; content?: Record<string, { schema?: unknown }> };
  const content = isObj(rb) && rb.content ? rb.content : {};
  const first = Object.keys(content)[0];
  return { required: Boolean(rb.required), contentTypes: Object.keys(content), schema: first ? content[first]?.schema : undefined };
}

export function buildIndex(files: SpecFile[], specCommit = "unknown"): OperationIndex {
  const parsed = files.flatMap((f) => {
    const meta = parseFileName(f.fileName);
    return meta ? [{ ...f, ...meta }] : [];
  });
  const versionsBy = new Map<string, string[]>();
  for (const f of parsed) versionsBy.set(f.service, [...(versionsBy.get(f.service) ?? []), f.version]);
  const preferred = new Map([...versionsBy].map(([s, v]) => [s, preferredVersion(v)]));

  const operations: Operation[] = [];
  const used = new Set<string>();
  const sorted = [...parsed].sort((a, b) => a.fileName.localeCompare(b.fileName));
  for (const { doc, service, version } of sorted) {
    const isPreferred = preferred.get(service) === version;
    const prefix = isPreferred ? service : `${service}@${version}`;
    const server = (doc.servers?.[0]?.url ?? `https://${service}.api.stackit.cloud`).replace(/\/$/, "");
    for (const [path, item] of Object.entries(doc.paths ?? {})) {
      const shared = Array.isArray(item.parameters) ? item.parameters : [];
      for (const method of METHODS) {
        const op = item[method];
        if (!isObj(op)) continue;
        const base = `${prefix}.${slug(String(op.operationId ?? `${method}_${path}`))}`;
        let id = base;
        for (let n = 2; used.has(id); n++) id = `${base}_${n}`;
        used.add(id);
        const params = [...shared, ...(Array.isArray(op.parameters) ? op.parameters : [])]
          .map((p) => toParam(p, doc))
          .filter((p): p is OperationParam => p !== undefined);
        const summary = String(op.summary ?? op.description ?? `${method.toUpperCase()} ${path}`).trim();
        operations.push({
          id,
          service,
          version,
          preferred: isPreferred,
          maturity: maturityOf(version),
          method,
          path,
          summary: summary.slice(0, 200),
          description: typeof op.description === "string" && op.description.trim() !== summary ? op.description.trim().slice(0, 500) : undefined,
          write: method !== "get",
          params,
          body: toBody(op.requestBody, doc),
          server,
          regionalHost: server.includes("{region}"),
        });
      }
    }
  }
  return { specCommit, generatedFrom: parsed.length, operations };
}

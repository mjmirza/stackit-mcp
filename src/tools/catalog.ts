import index from "../data/operations.json" with { type: "json" };
import type { Operation, OperationIndex } from "../spec/types.js";

export const INDEX = index as OperationIndex;
export const OPERATIONS: readonly Operation[] = INDEX.operations;
const BY_ID = new Map(OPERATIONS.map((o) => [o.id, o]));

export const getOperation = (id: string) => BY_ID.get(id);
export const services = () => [...new Set(OPERATIONS.map((o) => o.service))].sort();

const tokenize = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1);

export interface SearchOptions {
  service?: string;
  writesOnly?: boolean;
  allVersions?: boolean;
  limit?: number;
}

/** Keyword scoring: id and summary weigh more than path and description. Preferred versions only, unless asked. */
export function searchOperations(query: string, opts: SearchOptions = {}): Operation[] {
  const terms = tokenize(query);
  const pool = OPERATIONS.filter((o) => (opts.allVersions || o.preferred) && (!opts.service || o.service === opts.service) && (!opts.writesOnly || o.write));
  const scored = pool.map((o) => {
    const fields: [string, number][] = [[o.id, 3], [o.summary, 3], [o.service, 2], [o.path, 2], [o.description ?? "", 1]];
    let score = 0;
    for (const t of terms) for (const [text, w] of fields) if (text.toLowerCase().includes(t)) score += w;
    return { o, score };
  });
  const hits = terms.length ? scored.filter((s) => s.score > 0) : scored;
  return hits.sort((a, b) => b.score - a.score || a.o.id.localeCompare(b.o.id)).slice(0, opts.limit ?? 15).map((s) => s.o);
}

export const summarize = (o: Operation) => ({ id: o.id, method: o.method.toUpperCase(), path: o.path, summary: o.summary, write: o.write, ...(o.maturity !== "stable" ? { maturity: o.maturity } : {}) });

export function describe(o: Operation, maxSchemaChars = 20_000) {
  const schema = o.body?.schema === undefined ? undefined : JSON.stringify(o.body.schema);
  return {
    ...summarize(o),
    service: o.service,
    version: o.version,
    description: o.description,
    params: o.params.map((p) => ({ name: p.name, in: p.in, required: p.required, description: p.description, schema: p.schema })),
    body: o.body && {
      required: o.body.required,
      contentTypes: o.body.contentTypes,
      schema: schema && schema.length > maxSchemaChars ? `${schema.slice(0, maxSchemaChars)}... [truncated]` : o.body.schema,
    },
    defaults: { region: "filled from STACKIT_REGION unless given", projectId: "filled from STACKIT_PROJECT_ID unless given" },
  };
}

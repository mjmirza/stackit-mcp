import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { buildUrl, callOperation, CallError, checkProjectLock, type CallDeps, type CallInput } from "../api/client.js";
import type { Operation } from "../spec/types.js";
import { AuthError } from "../auth/token-source.js";
import { describe, getOperation, searchOperations, services, summarize } from "./catalog.js";
import { checkConfirmToken, issueConfirmToken } from "./confirm.js";
import { FileError, saveFile } from "../files/save.js";

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] });
const fail = (message: string) => ({ ...text(message), isError: true });
const scalar = z.union([z.string(), z.number(), z.boolean()]);

export function registerGenericTools(server: McpServer, deps: (signal?: AbortSignal) => CallDeps): void {
  server.registerTool(
    "stackit_search_operations",
    {
      title: "Search STACKIT API operations",
      description:
        "Find any of the ~1,000 STACKIT API operations (servers, networks, Kubernetes/SKE, Postgres, MongoDB, object storage, DNS, secrets, KMS, load balancers, IAM, cost and more) by keywords. Returns operation ids for stackit_describe_operation and stackit_call.",
      inputSchema: {
        query: z.string().describe("Keywords, e.g. 'list servers', 'create postgres instance', 'dns record'"),
        service: z.string().optional().describe(`Limit to one service: ${services().join(", ")}`),
        writes_only: z.boolean().optional().describe("Only operations that change something"),
        all_versions: z.boolean().optional().describe("Also search older and pre-release API versions"),
        limit: z.number().int().min(1).max(50).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query, service, writes_only, all_versions, limit }) => {
      const hits = searchOperations(query, { service, writesOnly: writes_only, allVersions: all_versions, limit });
      return text(hits.length ? hits.map(summarize) : "No matching STACKIT operations. Try other keywords or drop the service filter.");
    },
  );

  server.registerTool(
    "stackit_describe_operation",
    {
      title: "Describe a STACKIT API operation",
      description: "Show the parameters and request body schema of one STACKIT operation before calling it.",
      inputSchema: { operation_id: z.string().describe("Id from stackit_search_operations") },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ operation_id }) => {
      const op = getOperation(operation_id);
      return op ? text(describe(op)) : fail(`Unknown operation "${operation_id}". Use stackit_search_operations first.`);
    },
  );

  server.registerTool(
    "stackit_call",
    {
      title: "Call a STACKIT API operation",
      description:
        "Call any STACKIT operation by id. Reads run directly. Anything that creates, changes or deletes returns a preview and a confirm_token first, and only runs when called again with confirm: true and that token. Creating resources can cost money; say so to the user before confirming.",
      inputSchema: {
        operation_id: z.string(),
        path_params: z.record(z.string(), z.union([z.string(), z.number()])).optional().describe("projectId and region default to STACKIT_PROJECT_ID and STACKIT_REGION"),
        query: z.record(z.string(), z.union([scalar, z.array(scalar)])).optional(),
        body: z.unknown().optional().describe("JSON request body"),
        confirm: z.boolean().optional().describe("Must be true to run an operation that changes something"),
        confirm_token: z.string().optional().describe("The token from the preview of this exact call"),
        region: z.string().optional().describe("Region for this call, e.g. eu01 (Germany) or eu02 (Austria). Defaults to STACKIT_REGION."),
        save_to: z.string().optional().describe("Absolute path to save the answer to, owner-only, e.g. a kubeconfig. The answer then is not shown in the chat."),
        save_field: z.string().optional().describe("Save only this top-level field of a JSON answer, e.g. 'kubeconfig'"),
        overwrite: z.boolean().optional().describe("Allow save_to to replace an existing file"),
      },
      annotations: { destructiveHint: true, openWorldHint: true },
    },
    async ({ operation_id, ...args }, extra) => {
      const op = getOperation(operation_id);
      if (!op) return fail(`Unknown operation "${operation_id}". Use stackit_search_operations first.`);
      return executeCall(op, args, { ...deps(extra.signal), ...(args.region ? { region: args.region } : {}) });
    },
  );
}

export interface CallArgs {
  path_params?: Record<string, string | number>;
  query?: CallInput["query"];
  body?: unknown;
  confirm?: boolean;
  confirm_token?: string;
  region?: string;
  save_to?: string;
  save_field?: string;
  overwrite?: boolean;
}

/** The one safety path every tool that calls STACKIT goes through: lock, preview, confirm, call, save. */
export async function executeCall(op: Operation, a: CallArgs, d: CallDeps) {
  const input = { pathParams: a.path_params, query: a.query, body: a.body };
  try {
    checkProjectLock(op, d, input);
    const url = buildUrl(op, d, input).toString();
    const fingerprint = { operation_id: op.id, url, body: a.body ?? null };
    if (op.write && a.confirm !== true)
      return text({
        preview: true,
        note: `This ${op.method.toUpperCase()} changes your STACKIT account${op.method === "post" || op.method === "put" ? " and may create a billed resource" : ""}. Nothing was sent. Show this to the user, and call again with confirm: true and the confirm_token once they agree.`,
        method: op.method.toUpperCase(),
        url,
        body: a.body,
        ...(op.method === "post" || op.method === "put"
          ? { cost: "Check the price with stackit_price before confirming. STACKIT bills every started hour, so even a short-lived resource costs at least one hour." }
          : {}),
        confirm_token: issueConfirmToken(fingerprint),
      });
    if (op.write) {
      const refused = checkConfirmToken(a.confirm_token, fingerprint);
      if (refused) return fail(refused);
    }
    const r = await callOperation(op, input, d);
    if (a.save_to && r.status < 300) {
      const field = a.save_field ? (r.body as Record<string, unknown> | null)?.[a.save_field] : r.body;
      if (field === undefined || field === null) return fail(`The answer has no "${a.save_field}" field to save.`);
      const path = saveFile(a.save_to, typeof field === "string" ? field : JSON.stringify(field, null, 2), a.overwrite === true);
      return text({ status: r.status, url: r.url, saved_to: path, note: "Saved owner-only (0600). The content is not repeated here." });
    }
    const out = { ...r, ...(op.write && r.status >= 500 ? { note: "STACKIT answered with a server error. The change may still have been applied, so check before sending it again." } : {}) };
    return r.status >= 400 ? { ...text(out), isError: true } : text(out);
  } catch (e) {
    if (e instanceof CallError || e instanceof AuthError || e instanceof FileError) return fail(e.message);
    return fail(`STACKIT call failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

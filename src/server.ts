import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallDeps } from "./api/client.js";
import { resolveTokenSource, type TokenSource } from "./auth/token-source.js";
import { loadConfig } from "./config.js";
import { registerGenericTools } from "./tools/generic.js";
import { VERSION } from "./version.js";

export function createServer(opts: { tokens?: TokenSource; env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch } = {}): McpServer {
  const config = loadConfig(opts.env);
  // Sign-in is resolved lazily, so a missing login is reported by the tool call that needs it.
  let tokens = opts.tokens;
  const lazyTokens: TokenSource = {
    get kind() {
      return (tokens ??= resolveTokenSource({ env: opts.env })).kind;
    },
    token: (signal) => (tokens ??= resolveTokenSource({ env: opts.env })).token(signal),
  };
  const server = new McpServer(
    { name: "stackit-mcp", version: VERSION },
    { instructions: "Manage STACKIT cloud resources. Find operations with stackit_search_operations, inspect them with stackit_describe_operation, run them with stackit_call. Changes always need a preview and the user's confirmation." },
  );
  const deps = (signal?: AbortSignal): CallDeps => ({ ...config, tokens: lazyTokens, signal, fetchImpl: opts.fetchImpl });
  registerGenericTools(server, deps);
  return server;
}

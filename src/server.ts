import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallDeps } from "./api/client.js";
import { resolveTokenSource, type TokenSource } from "./auth/token-source.js";
import { loadConfig } from "./config.js";
import { registerGenericTools } from "./tools/generic.js";
import { registerPriceTool } from "./tools/price.js";
import { registerSetupTool } from "./tools/setup.js";
import { registerWaitTool } from "./tools/wait.js";
import { registerObjectStorageTool } from "./tools/object-storage.js";
import { registerImageUploadTool } from "./tools/image-upload.js";
import { registerTypedTools } from "./tools/typed.js";
import { registerCliTool } from "./tools/cli.js";
import { VERSION } from "./version.js";

export interface ServerOptions {
  tokens?: TokenSource;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}

export function createServer(opts: ServerOptions = {}): McpServer {
  const env = opts.env ?? process.env;
  const config = loadConfig(env);
  // Resolved lazily, so a missing login is reported by the tool that needs it, and reset after a new login.
  let tokens = opts.tokens;
  const current = () => (tokens ??= resolveTokenSource({ env }));
  const lazyTokens: TokenSource = {
    get kind() {
      return current().kind;
    },
    token: (signal) => current().token(signal),
  };
  const server = new McpServer(
    { name: "stackit-mcp", version: VERSION },
    {
      instructions:
        "Manage STACKIT cloud resources. If a tool says nobody is signed in, call stackit_setup with action 'login'. Find operations with stackit_search_operations, inspect them with stackit_describe_operation, run them with stackit_call. Changes always need a preview and the user's confirmation.",
    },
  );
  const deps = (signal?: AbortSignal): CallDeps => ({ ...config, tokens: lazyTokens, signal, fetchImpl: opts.fetchImpl });
  registerSetupTool(server, { tokens: () => lazyTokens, resetTokens: () => (tokens = opts.tokens), config, env });
  registerGenericTools(server, deps);
  registerPriceTool(server, { tokens: lazyTokens, region: config.region });
  registerWaitTool(server, deps);
  registerObjectStorageTool(server, { region: config.region, env, fetchImpl: opts.fetchImpl });
  registerImageUploadTool(server, deps);
  registerTypedTools(server, deps);
  registerCliTool(server, { config, env });
  return server;
}

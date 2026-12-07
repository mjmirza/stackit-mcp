// Starts the built server over stdio like an MCP client would, and calls real STACKIT through it.
// Usage: npm run build && STACKIT_MEMBER=<login email> npx tsx test/live/e2e.ts
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const member = process.env.STACKIT_MEMBER;
if (!member) throw new Error("Set STACKIT_MEMBER to your STACKIT login email.");
const client = new Client({ name: "e2e", version: "0" });
await client.connect(new StdioClientTransport({ command: "node", args: ["dist/index.js"], env: { ...process.env } as Record<string, string> }));
const tools = (await client.listTools()).tools.map((t) => t.name);
console.log("tools:", tools.join(", "));
const r = (await client.callTool({ name: "stackit_call", arguments: { operation_id: "resource-manager.listorganizations", query: { member } } })) as { content: { text: string }[]; isError?: boolean };
const out = JSON.parse(r.content[0].text) as { status: number; body: { items?: { name: string; lifecycleState: string }[] } };
console.log("listorganizations via MCP:", "HTTP", out.status, "isError", r.isError === true, (out.body.items ?? []).map((o) => `${o.name} [${o.lifecycleState}]`));
await client.close();

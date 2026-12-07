// Runs a harmless read through the built server's stackit_cli tool. Usage: npm run build && npx tsx test/live/cli-probe.ts
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const client = new Client({ name: "cli-probe", version: "0" });
await client.connect(new StdioClientTransport({ command: "node", args: ["dist/index.js"], env: { ...process.env } as Record<string, string> }));
const r = (await client.callTool({ name: "stackit_cli", arguments: { args: ["project", "list"] } })) as { content: { text: string }[]; isError?: boolean };
console.log("isError:", r.isError === true, r.content[0].text.slice(0, 300));
const w = (await client.callTool({ name: "stackit_cli", arguments: { args: ["dns", "zone", "delete", "z1"] } })) as { content: { text: string }[] };
console.log("write preview:", (JSON.parse(w.content[0].text) as { preview: boolean }).preview);
await client.close();

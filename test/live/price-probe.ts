// Asks the built server for live STACKIT prices over stdio. Usage: npm run build && npx tsx test/live/price-probe.ts
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const client = new Client({ name: "price-probe", version: "0" });
await client.connect(new StdioClientTransport({ command: "node", args: ["dist/index.js"], env: { ...process.env } as Record<string, string> }));
for (const query of ["t1.1", "postgresql flex 2.4 single", "kubernetes engine", "valkey"]) {
  const t0 = Date.now();
  const r = (await client.callTool({ name: "stackit_price", arguments: { query, limit: 2 } })) as { content: { text: string }[] };
  const body = r.content[0].text;
  const parsed = body.startsWith("{") ? (JSON.parse(body) as { prices: { sku: string; eur_per_hour: number }[] }).prices.map((p) => `${p.sku} €${p.eur_per_hour}/h`) : body;
  console.log(`${query} (${Date.now() - t0} ms):`, parsed);
}
await client.close();

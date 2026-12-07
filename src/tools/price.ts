import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TokenSource } from "../auth/token-source.js";
import { describeSku, loadSkus, searchSkus } from "../pricing/catalog.js";

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] });

export function registerPriceTool(server: McpServer, deps: { tokens: TokenSource; region: string }): void {
  server.registerTool(
    "stackit_price",
    {
      title: "Look up STACKIT prices",
      description:
        "Live STACKIT list prices (net, EUR) from STACKIT's own price catalog. Search by SKU or product words, e.g. 't1.1', 'postgresql flex single', 'kubernetes engine', 'dns-100'. Use it before creating anything so the user sees the cost. STACKIT bills every started hour.",
      inputSchema: {
        query: z.string().describe("Words from the SKU or product name"),
        region: z.string().optional().describe("Region such as eu01 or eu02. Defaults to STACKIT_REGION."),
        limit: z.number().int().min(1).max(50).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ query, region, limit }) => {
      try {
        const hits = searchSkus(await loadSkus({ tokens: deps.tokens }), query, region ?? deps.region, limit);
        if (!hits.length) return text(`No STACKIT price found for "${query}" in ${region ?? deps.region}. The price is unknown, so do not assume it is free.`);
        return text({
          prices: hits.map(describeSku),
          notes: "Net prices without VAT. eur_per_hour is per started hour and per unit (storage and traffic SKUs are per GB). A month is STACKIT's 720-hour convention.",
        });
      } catch (e) {
        return { ...text(`Could not load STACKIT prices: ${e instanceof Error ? e.message : String(e)}`), isError: true };
      }
    },
  );
}

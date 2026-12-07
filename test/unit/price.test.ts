import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describeSku, loadSkus, resetPriceMemory, searchSkus, type Sku } from "../../src/pricing/catalog.js";

const tokens = { kind: "stackit-cli" as const, token: async () => "a.b.c" };
const sku = (name: string, value: string, region = "eu01") => ({ name, productName: "P", region, prices: [{ currencyCode: "EUR", value }] });

test("loadSkus follows every cursor page, then serves from cache without the network", async () => {
  resetPriceMemory();
  const dir = mkdtempSync(join(tmpdir(), "prices-"));
  const urls: string[] = [];
  const pages: Record<string, unknown> = {
    first: { data: [sku("Tiny Server-t1.1-EU01", "0.00304791667")], meta: { nextCursor: "c2" } },
    c2: { data: [sku("DNS-100-EU01", "0.00266275276")], meta: { nextCursor: "c3" } },
    c3: { data: [], meta: { nextCursor: "c4" } },
  };
  const fetchImpl = (async (url: string) => {
    urls.push(url);
    const cursor = new URL(url).searchParams.get("cursor") ?? "first";
    assert.equal(new URL(url).searchParams.get("pageSize"), "99");
    return new Response(JSON.stringify(pages[cursor]), { status: 200 });
  }) as unknown as typeof fetch;
  const cacheFile = join(dir, "prices.json");
  const skus = await loadSkus({ tokens, fetchImpl, cacheFile });
  assert.deepEqual(skus.map((s) => s.name), ["Tiny Server-t1.1-EU01", "DNS-100-EU01"]);
  assert.equal(urls.length, 3, "an empty page ends paging");
  resetPriceMemory();
  const offline = (async () => { throw new Error("network must not be used"); }) as unknown as typeof fetch;
  assert.equal((await loadSkus({ tokens, fetchImpl: offline, cacheFile })).length, 2);
  rmSync(dir, { recursive: true, force: true });
});

test("an HTTP error from the price list is reported, not treated as an empty catalog", async () => {
  resetPriceMemory();
  const dir = mkdtempSync(join(tmpdir(), "prices-"));
  const fetchImpl = (async () => new Response("{}", { status: 500 })) as unknown as typeof fetch;
  await assert.rejects(loadSkus({ tokens, fetchImpl, cacheFile: join(dir, "p.json") }), /HTTP 500/);
  rmSync(dir, { recursive: true, force: true });
});

test("searchSkus needs every word, respects region, and lists cheapest first", () => {
  const skus: Sku[] = [
    { name: "PostgreSQL-Flex-2.4-Replica-EU01", region: "eu01", eurPerUnit: 0.197 },
    { name: "PostgreSQL-Flex-2.4-Single-EU01", region: "eu01", eurPerUnit: 0.126 },
    { name: "PostgreSQL-Flex-2.4-Single-EU02", region: "eu02", eurPerUnit: 0.132 },
    { name: "Tiny Server-t1.1-EU01", region: "eu01", eurPerUnit: 0.003 },
  ];
  assert.deepEqual(searchSkus(skus, "postgresql flex", "eu01").map((s) => s.name), ["PostgreSQL-Flex-2.4-Single-EU01", "PostgreSQL-Flex-2.4-Replica-EU01"]);
  assert.deepEqual(searchSkus(skus, "t1.1").map((s) => s.name), ["Tiny Server-t1.1-EU01"]);
  assert.equal(searchSkus(skus, "valkey").length, 0);
  assert.equal(describeSku(skus[3]).eur_per_month_720h, 2.16);
});

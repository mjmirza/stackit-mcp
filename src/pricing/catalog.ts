import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { TokenSource } from "../auth/token-source.js";

const PIM = "https://pim.api.stackit.cloud/v2/skus";
const PAGE = 99; // STACKIT refuses page sizes of 100 and above
const TTL_MS = 24 * 3_600_000;
export const CACHE_FILE = join(homedir(), ".stackit-mcp", "cache", "prices.json");

export interface Sku {
  name: string;
  product?: string;
  region?: string;
  eurPerUnit: number;
  unit?: string;
}

export interface PriceDeps {
  tokens: TokenSource;
  fetchImpl?: typeof fetch;
  cacheFile?: string;
  now?: () => number;
}

interface RawSku {
  name?: string;
  productName?: string;
  region?: string;
  focusConsumedUnit?: string;
  prices?: { currencyCode?: string; value?: string }[];
}

function toSku(s: RawSku): Sku | undefined {
  const eur = s.prices?.find((p) => p.currencyCode === "EUR");
  const value = Number(eur?.value);
  if (!s.name || !Number.isFinite(value)) return undefined;
  return { name: s.name, product: s.productName, region: s.region, eurPerUnit: value, unit: s.focusConsumedUnit };
}

async function fetchPage(deps: PriceDeps, cursor?: string): Promise<{ skus: Sku[]; next?: string }> {
  const url = `${PIM}?pageSize=${PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
  const res = await (deps.fetchImpl ?? fetch)(url, { headers: { authorization: `Bearer ${await deps.tokens.token()}` }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`STACKIT price list answered HTTP ${res.status}.`);
  const body = (await res.json()) as { data?: RawSku[]; meta?: { nextCursor?: string } };
  return { skus: (body.data ?? []).map(toSku).filter((s): s is Sku => s !== undefined), next: body.data?.length ? body.meta?.nextCursor : undefined };
}

/** Pages are cursor-linked, so each one waits for the previous; recursion keeps that explicit. */
async function fetchAll(deps: PriceDeps, cursor?: string, acc: Sku[] = [], pages = 0): Promise<Sku[]> {
  if (pages >= 100) throw new Error("STACKIT price list did not end after 100 pages.");
  const { skus, next } = await fetchPage(deps, cursor);
  acc.push(...skus);
  return next ? fetchAll(deps, next, acc, pages + 1) : acc;
}

let memory: { at: number; skus: Sku[] } | undefined;

/** The full STACKIT price catalog, from memory, then a 24-hour disk cache, then the live PIM API. */
export async function loadSkus(deps: PriceDeps): Promise<Sku[]> {
  const now = (deps.now ?? Date.now)();
  if (memory && now - memory.at < TTL_MS) return memory.skus;
  const file = deps.cacheFile ?? CACHE_FILE;
  try {
    const cached = JSON.parse(readFileSync(file, "utf8")) as { at: number; skus: Sku[] };
    if (now - cached.at < TTL_MS && Array.isArray(cached.skus) && cached.skus.length) return (memory = cached).skus;
  } catch {
    /* no usable cache */
  }
  const skus = await fetchAll(deps);
  memory = { at: now, skus };
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(memory));
  } catch {
    /* a read-only home folder only costs a slower next start */
  }
  return skus;
}

export function resetPriceMemory(): void {
  memory = undefined;
}

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean);

/** Every query word must appear in the SKU name or product. Exact name matches come first. */
export function searchSkus(skus: Sku[], query: string, region?: string, limit = 15): Sku[] {
  const q = words(query);
  const r = region?.toLowerCase();
  return skus
    .filter((s) => (!r || s.region === r) && q.every((w) => `${s.name} ${s.product ?? ""}`.toLowerCase().includes(w)))
    .sort((a, b) => Number(b.name.toLowerCase() === query.toLowerCase()) - Number(a.name.toLowerCase() === query.toLowerCase()) || a.eurPerUnit - b.eurPerUnit)
    .slice(0, limit);
}

/** Hourly SKUs are priced per hour; a month is STACKIT's own 720-hour convention. */
export function describeSku(s: Sku) {
  return { sku: s.name, product: s.product, region: s.region, eur_per_hour: s.eurPerUnit, eur_per_month_720h: Number((s.eurPerUnit * 720).toFixed(2)), consumed_unit: s.unit };
}

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// A preview hands out a token bound to the exact call; only that call, within the TTL, may run with it.
const SECRET = randomBytes(32);
const TTL_MS = 10 * 60_000;

const canonical = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(canonical).join(",")}]` : v && typeof v === "object"
    ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`
    : JSON.stringify(v ?? null);

const sign = (fingerprint: unknown, issued: number) => createHmac("sha256", SECRET).update(`${issued}.${canonical(fingerprint)}`).digest("base64url");

export function issueConfirmToken(fingerprint: unknown, now = Date.now()): string {
  return `${now}.${sign(fingerprint, now)}`;
}

/** Returns why the token is refused, or undefined when it matches this exact call and is fresh. */
export function checkConfirmToken(token: string | undefined, fingerprint: unknown, now = Date.now()): string | undefined {
  if (!token) return "confirm_token is missing. Call without confirm first to get a preview and its token.";
  const [issuedRaw, mac] = token.split(".");
  const issued = Number(issuedRaw);
  if (!Number.isFinite(issued) || !mac) return "confirm_token is malformed. Request a new preview.";
  if (now - issued > TTL_MS || issued > now + 1000) return "confirm_token has expired. Request a new preview.";
  const expected = Buffer.from(sign(fingerprint, issued));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given))
    return "confirm_token does not match this call. Something changed since the preview; request a new preview.";
  return undefined;
}

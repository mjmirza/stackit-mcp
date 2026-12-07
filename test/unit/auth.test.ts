import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createVerify } from "node:crypto";
import { AuthError, CliSource, jwtExpiryMs, resolveTokenSource, ServiceAccountSource, signAssertion, TOKEN_URL } from "../../src/auth/token-source.js";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const key = { credentials: { kid: "kid-1", iss: "sa@example", sub: "00000000-0000-0000-0000-000000000001", aud: "https://stackit-service-account-prod.apps.01.cf.eu01.stackit.cloud" } };

const jwt = (expSec: number) => `h.${Buffer.from(JSON.stringify({ exp: expSec })).toString("base64url")}.s`;

test("signAssertion produces a valid RS512 JWT with the SDK's claims", () => {
  const now = 1_800_000_000_000;
  const [h, c, s] = signAssertion(key, pem, now).split(".");
  const header = JSON.parse(Buffer.from(h, "base64url").toString());
  const claims = JSON.parse(Buffer.from(c, "base64url").toString());
  assert.deepEqual(header, { alg: "RS512", typ: "JWT", kid: "kid-1" });
  assert.equal(claims.iss, key.credentials.iss);
  assert.equal(claims.sub, key.credentials.sub);
  assert.equal(claims.aud, key.credentials.aud);
  assert.equal(claims.exp - claims.iat, 3600);
  assert.ok(createVerify("RSA-SHA512").update(`${h}.${c}`).verify(publicKey, Buffer.from(s, "base64url")));
});

test("jwtExpiryMs reads exp and tolerates garbage", () => {
  assert.equal(jwtExpiryMs(jwt(100)), 100_000);
  assert.equal(jwtExpiryMs("nope"), undefined);
  assert.equal(jwtExpiryMs("a.!!!.b"), undefined);
});

test("service account: exchanges once, caches, refreshes near expiry", async () => {
  let now = 1_000_000;
  const calls: string[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push(url);
    const form = new URLSearchParams(String(init.body));
    assert.equal(form.get("grant_type"), "urn:ietf:params:oauth:grant-type:jwt-bearer");
    return new Response(JSON.stringify({ access_token: jwt(now / 1000 + 600) }), { status: 200 });
  }) as unknown as typeof fetch;
  const src = new ServiceAccountSource(key, pem, fetchImpl, () => now);
  await src.token();
  await src.token();
  assert.deepEqual(calls, [TOKEN_URL]);
  now += 590_000; // inside the refresh leeway
  await src.token();
  assert.equal(calls.length, 2);
});

test("service account: rejected key, network failure and empty answer become clear AuthErrors", async () => {
  const rejected = new ServiceAccountSource(key, pem, (async () => new Response("Key with kid kid-1 was not found", { status: 400 })) as unknown as typeof fetch);
  await assert.rejects(rejected.token(), (e) => e instanceof AuthError && /rotated/.test(e.message));
  const down = new ServiceAccountSource(key, pem, (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch);
  await assert.rejects(down.token(), (e) => e instanceof AuthError && /Could not reach/.test(e.message));
  const empty = new ServiceAccountSource(key, pem, (async () => new Response("{}", { status: 200 })) as unknown as typeof fetch);
  await assert.rejects(empty.token(), /without an access token/);
});

test("cli source: uses the CLI token, caches it, explains a missing CLI or session", async () => {
  let runs = 0;
  const ok = new CliSource("stackit", async (_cmd, args) => {
    runs++;
    assert.deepEqual(args, ["auth", "get-access-token", "--output-format", "json"]);
    return JSON.stringify({ access_token: jwt(Date.now() / 1000 + 600) });
  });
  await ok.token();
  await ok.token();
  assert.equal(runs, 1);
  const missing = new CliSource("stackit", async () => { throw Object.assign(new Error("spawn"), { code: "ENOENT" }); });
  await assert.rejects(missing.token(), /not installed/);
  const expired = new CliSource("stackit", async () => { throw Object.assign(new Error("exit 1"), { code: 1 }); });
  await assert.rejects(expired.token(), /No active STACKIT CLI session.*stackit_setup/);
  const junk = new CliSource("stackit", async () => "not a token");
  await assert.rejects(junk.token(), /no usable token/);
});

test("resolveTokenSource: key file wins, CLI is the fallback, broken keys explain themselves", () => {
  assert.equal(resolveTokenSource({ env: {} }).kind, "stackit-cli");
  const withKey = resolveTokenSource({ env: { STACKIT_SERVICE_ACCOUNT_KEY_PATH: "/k.json" }, readFile: () => JSON.stringify({ ...key, credentials: { ...key.credentials, privateKey: pem } }) });
  assert.equal(withKey.kind, "service-account");
  assert.throws(() => resolveTokenSource({ env: { STACKIT_SERVICE_ACCOUNT_KEY_PATH: "/k.json" }, readFile: () => "{" }), /not valid JSON/);
  assert.throws(() => resolveTokenSource({ env: { STACKIT_SERVICE_ACCOUNT_KEY_PATH: "/k.json" }, readFile: () => "{}" }), /not a STACKIT service account key/);
  assert.throws(() => resolveTokenSource({ env: { STACKIT_SERVICE_ACCOUNT_KEY_PATH: "/k.json" }, readFile: () => JSON.stringify(key) }), /no private key/);
  assert.throws(() => resolveTokenSource({ env: { STACKIT_SERVICE_ACCOUNT_KEY_PATH: "/nope" }, readFile: () => { throw new Error("ENOENT"); } }), /Cannot read/);
});

test("parallel requests share one token fetch instead of racing the CLI", async () => {
  let runs = 0;
  const src = new CliSource("stackit", async () => {
    runs++;
    await new Promise((r) => setTimeout(r, 20));
    return JSON.stringify({ access_token: jwt(Date.now() / 1000 + 600) });
  });
  const tokens = await Promise.all(Array.from({ length: 6 }, () => src.token()));
  assert.equal(runs, 1);
  assert.equal(new Set(tokens).size, 1);
});

test("a failed shared fetch is not cached, so the next call tries again", async () => {
  let runs = 0;
  const src = new CliSource("stackit", async () => {
    runs++;
    if (runs === 1) throw Object.assign(new Error("exit 1"), { code: 1 });
    return JSON.stringify({ access_token: jwt(Date.now() / 1000 + 600) });
  });
  await assert.rejects(src.token());
  await src.token();
  assert.equal(runs, 2);
});

test("cli source with a lookup: a missing CLI points to the setup tool", async () => {
  const src = new CliSource(async () => undefined, async () => "unused");
  await assert.rejects(src.token(), /not installed.*stackit_setup/);
});

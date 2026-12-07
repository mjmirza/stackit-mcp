import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { buildUrl, callOperation, CallError, type CallDeps } from "../../src/api/client.js";
import index from "../../src/data/operations.json" with { type: "json" };
import type { Operation, OperationIndex } from "../../src/spec/types.js";

const ops = (index as OperationIndex).operations;
const byId = (id: string) => ops.find((o) => o.id === id)!;
const tokens = { kind: "stackit-cli" as const, token: async () => "a.b.c" };
const PROJECT = "11111111-1111-1111-1111-111111111111";

function deps(responses: (Response | Error)[], extra: Partial<CallDeps> = {}) {
  const seen: { url: string; method: string; body?: string }[] = [];
  const sleeps: number[] = [];
  const fetchImpl = (async (url: URL, init: RequestInit) => {
    seen.push({ url: String(url), method: String(init.method), body: init.body as string | undefined });
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    if (next instanceof Error) throw next;
    return next;
  }) as unknown as typeof fetch;
  return { d: { tokens, region: "eu01", projectId: PROJECT, fetchImpl, sleep: async (ms: number) => void sleeps.push(ms), ...extra } as CallDeps, seen, sleeps };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("every operation builds a STACKIT https URL once its path parameters are given", () => {
  for (const op of ops) {
    const pp = Object.fromEntries(op.params.filter((p) => p.in === "path").map((p) => [p.name, "x1"]));
    const url = buildUrl(op, { region: "eu01" }, { pathParams: pp });
    assert.equal(url.protocol, "https:");
    assert.match(url.hostname, /\.stackit\.cloud$/, op.id);
    assert.ok(!url.hostname.includes("{") && !url.pathname.includes("%7B"), `${op.id} left a template in ${url}`);
  }
});

test("region goes into the host for regional hosts and into the path otherwise", () => {
  const ske = byId("ske.listclusters");
  assert.equal(buildUrl(ske, { region: "eu02", projectId: PROJECT }).toString(), `https://ske.api.stackit.cloud/v2/projects/${PROJECT}/regions/eu02/clusters`);
  const regionalHost = ops.find((o) => o.preferred && o.regionalHost)!;
  const pp = Object.fromEntries(regionalHost.params.filter((p) => p.in === "path").map((p) => [p.name, "x"]));
  assert.match(buildUrl(regionalHost, { region: "eu02" }, { pathParams: pp }).hostname, /\.api\.eu02\.stackit\.cloud$/);
});

test("path values are encoded as one segment; dot segments and bad regions are refused", () => {
  fc.assert(
    fc.property(fc.string({ minLength: 1 }).filter((s) => s !== "." && s !== ".."), (name) => {
      const url = buildUrl(byId("ske.getcluster"), { region: "eu01", projectId: PROJECT }, { pathParams: { clusterName: name } });
      assert.equal(url.pathname.split("/").length, 8, `"${name}" escaped its segment: ${url.pathname}`);
    }),
  );
  assert.throws(() => buildUrl(byId("ske.getcluster"), { region: "eu01", projectId: PROJECT }, { pathParams: { clusterName: ".." } }), CallError);
  assert.throws(() => buildUrl(byId("ske.listclusters"), { region: "eu01/../x", projectId: PROJECT }), /not a STACKIT region/);
  assert.throws(() => buildUrl(byId("ske.getcluster"), { region: "eu01" }), /Missing path parameter "projectId"/);
});

test("a read is retried on 503 and network errors, then succeeds", async () => {
  const { d, seen, sleeps } = deps([json(503, {}), new TypeError("fetch failed"), json(200, { items: [] })]);
  const r = await callOperation(byId("ske.listclusters"), {}, d);
  assert.equal(r.status, 200);
  assert.equal(r.attempts, 3);
  assert.equal(seen.length, 3);
  assert.equal(sleeps.length, 2);
});

test("a read gives up after three attempts with a clear error", async () => {
  const { d } = deps([new TypeError("down"), new TypeError("down"), new TypeError("down")]);
  await assert.rejects(callOperation(byId("ske.listclusters"), {}, d), /could not be reached after 3/);
});

test("a write is never retried: a 503 comes back as-is and a dropped connection warns it may have applied", async () => {
  const create = byId("ske.createorupdatecluster");
  const a = deps([json(503, { message: "busy" })]);
  const r = await callOperation(create, { pathParams: { clusterName: "c1" }, body: { name: "c1" } }, a.d);
  assert.equal(r.status, 503);
  assert.equal(a.seen.length, 1);
  const b = deps([new TypeError("socket hang up")]);
  await assert.rejects(callOperation(create, { pathParams: { clusterName: "c1" }, body: {} }, b.d), /may still have been applied/);
  assert.equal(b.seen.length, 1);
});

test("the project lock refuses other projects before anything is sent", async () => {
  const { d, seen } = deps([json(200, {})], { allowedProjects: [PROJECT] });
  await assert.rejects(callOperation(byId("ske.listclusters"), { pathParams: { projectId: "22222222-2222-2222-2222-222222222222" } }, d), /outside STACKIT_ALLOWED_PROJECTS/);
  await assert.rejects(callOperation(byId("resource-manager.getproject"), { pathParams: { id: "other" } }, d), /outside/);
  assert.equal(seen.length, 0);
  const ok = await callOperation(byId("ske.listclusters"), {}, d);
  assert.equal(ok.status, 200);
});

test("JSON bodies are sent as JSON and answers parsed; empty answers become null", async () => {
  const { d, seen } = deps([new Response(null, { status: 204 })]);
  const r = await callOperation(byId("ske.deletecluster"), { pathParams: { clusterName: "c1" } }, d);
  assert.equal(r.body, null);
  const e = deps([json(201, { name: "c1" })]);
  const r2 = await callOperation(byId("ske.createorupdatecluster"), { pathParams: { clusterName: "c1" }, body: { a: 1 } }, e.d);
  assert.deepEqual(r2.body, { name: "c1" });
  assert.equal(e.seen[0].body, '{"a":1}');
  assert.equal(seen[0].method, "DELETE");
});

test("regionId is filled from the default region just like region", () => {
  const op = byId("kms.listkeyrings");
  assert.equal(buildUrl(op, { region: "eu01", projectId: PROJECT }).toString(), `https://kms.api.stackit.cloud/v1/projects/${PROJECT}/regions/eu01/keyrings`);
});

test("every region-like path parameter is filled by default, for every operation", () => {
  for (const op of ops) {
    const pp = Object.fromEntries(op.params.filter((p) => p.in === "path" && !/^region(Id)?$/.test(p.name)).map((p) => [p.name, "x1"]));
    assert.doesNotThrow(() => buildUrl(op, { region: "eu01" }, { pathParams: pp }), op.id);
  }
});

test("the project lock also guards a second project named as consumerProjectId", async () => {
  const { d, seen } = deps([], { allowedProjects: [PROJECT] });
  await assert.rejects(
    callOperation(byId("iaas.getimageshareconsumer"), { pathParams: { imageId: "i1", consumerProjectId: "33333333-3333-3333-3333-333333333333" } }, d),
    /outside STACKIT_ALLOWED_PROJECTS/,
  );
  assert.equal(seen.length, 0);
});

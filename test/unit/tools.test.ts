import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../src/server.js";
import { checkConfirmToken, issueConfirmToken } from "../../src/tools/confirm.js";
import { TYPED } from "../../src/tools/typed.js";
import { getOperation } from "../../src/tools/catalog.js";

const PROJECT = "11111111-1111-1111-1111-111111111111";

interface Hit { id: string }
interface CallAnswer { status?: number; preview?: boolean; confirm_token?: string }

async function connect(responses: Response[] = []) {
  const sent: { url: string; method: string }[] = [];
  const fetchImpl = (async (url: URL, init: RequestInit) => {
    sent.push({ url: String(url), method: String(init.method) });
    return responses.shift() ?? new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  const server = createServer({ tokens: { kind: "stackit-cli", token: async () => "a.b.c" }, env: { STACKIT_PROJECT_ID: PROJECT }, fetchImpl });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const raw = async (name: string, args: Record<string, unknown>) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    return { text: r.content[0].text, isError: r.isError === true };
  };
  const hits = async (query: string) => JSON.parse((await raw("stackit_search_operations", { query, limit: 5 })).text) as Hit[];
  const callOp = async (args: Record<string, unknown>) => {
    const r = await raw("stackit_call", args);
    let answer: CallAnswer = {};
    try {
      answer = JSON.parse(r.text) as CallAnswer;
    } catch {
      /* plain text error */
    }
    return { ...r, answer };
  };
  return { client, hits, callOp, sent };
}

test("the server lists the 8 core tools plus every typed tool, and nothing else", async () => {
  const { client } = await connect();
  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  const core = ["stackit_call", "stackit_cli", "stackit_describe_operation", "stackit_object_storage", "stackit_price", "stackit_search_operations", "stackit_setup", "stackit_upload_image", "stackit_wait_for"];
  assert.deepEqual(names, [...core, ...TYPED.map(([n]) => n)].sort());
  assert.ok(names.length < 80, "keep the tool list small enough for reliable tool choice");
});

test("search finds the obvious operation for everyday asks", async () => {
  const { hits } = await connect();
  for (const [q, service] of [["list kubernetes clusters", "ske"], ["create postgres instance", "postgres-flex"], ["list servers", "iaas"], ["dns record sets", "dns"]] as const) {
    const found = await hits(q);
    assert.ok(found.some((h) => h.id.startsWith(`${service}.`)), `"${q}" did not surface ${service}: ${found.map((h) => h.id).join(", ")}`);
  }
});

test("a read runs directly and fills project and region defaults", async () => {
  const { callOp, sent } = await connect();
  const r = await callOp({ operation_id: "ske.listclusters" });
  assert.equal(r.isError, false);
  assert.equal(r.answer.status, 200);
  assert.equal(sent[0].url, `https://ske.api.stackit.cloud/v2/projects/${PROJECT}/regions/eu01/clusters`);
});

test("a write previews first, sends nothing, and only runs with the matching token", async () => {
  const { callOp, sent } = await connect();
  const args = { operation_id: "ske.deletecluster", path_params: { clusterName: "c1" } };
  const preview = await callOp(args);
  assert.equal(preview.answer.preview, true);
  assert.equal(sent.length, 0);
  assert.equal((await callOp({ ...args, confirm: true })).isError, true);
  const changed = await callOp({ ...args, path_params: { clusterName: "other" }, confirm: true, confirm_token: preview.answer.confirm_token });
  assert.equal(changed.isError, true);
  assert.match(changed.text, /does not match/);
  assert.equal(sent.length, 0);
  const ok = await callOp({ ...args, confirm: true, confirm_token: preview.answer.confirm_token });
  assert.equal(ok.isError, false);
  assert.deepEqual(sent.map((s) => s.method), ["DELETE"]);
});

test("unknown operations and HTTP errors come back as tool errors", async () => {
  const { callOp } = await connect([new Response('{"message":"forbidden"}', { status: 403, headers: { "content-type": "application/json" } })]);
  assert.equal((await callOp({ operation_id: "nope.nothing" })).isError, true);
  const denied = await callOp({ operation_id: "ske.listclusters" });
  assert.equal(denied.isError, true);
  assert.equal(denied.answer.status, 403);
});

test("confirm tokens expire and reject tampering", () => {
  const fp = { a: 1, b: [1, 2] };
  const t = issueConfirmToken(fp, 1_000_000);
  assert.equal(checkConfirmToken(t, { b: [1, 2], a: 1 }, 1_000_000 + 1000), undefined, "key order must not matter");
  assert.match(checkConfirmToken(t, fp, 1_000_000 + 11 * 60_000) ?? "", /expired/);
  assert.match(checkConfirmToken(t, { a: 2, b: [1, 2] }, 1_000_100) ?? "", /does not match/);
  assert.match(checkConfirmToken("garbage", fp) ?? "", /malformed/);
});

test("every typed tool points at a real, preferred operation", () => {
  for (const [name, id] of TYPED) {
    const op = getOperation(id);
    assert.ok(op, `${name} -> ${id} is missing`);
    assert.ok(op.preferred, `${name} uses a non-preferred version`);
  }
  assert.equal(new Set(TYPED.map(([n]) => n)).size, TYPED.length, "duplicate tool names");
});

test("typed tools fill project and region, and a typed create previews without sending", async () => {
  const { client, sent } = await connect();
  const list = (await client.callTool({ name: "stackit_list_servers", arguments: {} })) as { isError?: boolean };
  assert.equal(list.isError, undefined);
  assert.equal(sent[0].url, `https://iaas.api.stackit.cloud/v2/projects/${PROJECT}/regions/eu01/servers`);
  const create = (await client.callTool({ name: "stackit_create_dns_zone", arguments: { body: { name: "z", dnsName: "example.test" } } })) as { content: { text: string }[] };
  assert.equal((JSON.parse(create.content[0].text) as CallAnswer).preview, true);
  assert.equal(sent.length, 1, "the create must not be sent before confirmation");
});

test("a preview for a project outside the lock is refused up front", async () => {
  const fetchImpl = (async () => new Response("{}", { status: 200 })) as unknown as typeof fetch;
  const server = createServer({ tokens: { kind: "stackit-cli", token: async () => "a.b.c" }, env: { STACKIT_ALLOWED_PROJECTS: PROJECT }, fetchImpl });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const r = (await client.callTool({ name: "stackit_delete_server", arguments: { projectId: "99999999-9999-9999-9999-999999999999", serverId: "s1" } })) as { content: { text: string }[]; isError?: boolean };
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /outside STACKIT_ALLOWED_PROJECTS/);
});

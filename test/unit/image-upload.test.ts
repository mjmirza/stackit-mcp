import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../../src/server.js";
import { guessDiskFormat } from "../../src/tools/image-upload.js";

const PROJECT = "11111111-1111-1111-1111-111111111111";

test("guessDiskFormat maps the common extensions and refuses to guess otherwise", () => {
  assert.equal(guessDiskFormat("/x/ubuntu.qcow2"), "qcow2");
  assert.equal(guessDiskFormat("/x/live.ISO"), "iso");
  assert.equal(guessDiskFormat("/x/disk.img"), "raw");
  assert.equal(guessDiskFormat("/x/disk.vmdk"), undefined);
});

test("upload: preview, then create, then PUT the file bytes to the pre-signed address without a bearer token", async () => {
  const dir = mkdtempSync(join(tmpdir(), "img-"));
  const file = join(dir, "tiny.qcow2");
  writeFileSync(file, Buffer.from([1, 2, 3, 4]));
  const sent: { method: string; url: string; auth?: string; bytes?: number }[] = [];
  const fetchImpl = (async (u: URL | string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    sent.push({ method: String(init.method), url: String(u), auth: headers?.authorization, bytes: init.body instanceof Uint8Array ? init.body.length : undefined });
    if (String(u).includes("/images")) return new Response(JSON.stringify({ id: "img-1", uploadUrl: "https://upload.example/presigned?sig=1" }), { status: 201, headers: { "content-type": "application/json" } });
    return new Response("", { status: 200 });
  }) as unknown as typeof fetch;
  const server = createServer({ tokens: { kind: "stackit-cli", token: async () => "a.b.c" }, env: { STACKIT_PROJECT_ID: PROJECT }, fetchImpl });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (args: Record<string, unknown>) => (await client.callTool({ name: "stackit_upload_image", arguments: args })) as { content: { text: string }[]; isError?: boolean };
  const preview = await call({ file, name: "tiny" });
  assert.equal(sent.length, 0);
  const token = (JSON.parse(preview.content[0].text) as { confirm_token: string }).confirm_token;
  const done = await call({ file, name: "tiny", confirm: true, confirm_token: token });
  assert.equal(done.isError, undefined);
  assert.equal(sent[0].method, "POST");
  assert.match(sent[0].url, new RegExp(`/v2/projects/${PROJECT}/regions/eu01/images$`));
  assert.equal(sent[1].method, "PUT");
  assert.equal(sent[1].url, "https://upload.example/presigned?sig=1");
  assert.equal(sent[1].auth, undefined, "the pre-signed upload must not carry the STACKIT token");
  assert.equal(sent[1].bytes, 4);
  rmSync(dir, { recursive: true, force: true });
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { homedir } from "node:os";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { listObjects, loadS3Credentials, tags } from "../../src/s3/client.js";
import { createServer } from "../../src/server.js";

const creds = { accessKeyId: "AK", secretAccessKey: "SK" };
const xml = (s: string) => new Response(s, { status: 200, headers: { "content-type": "application/xml" } });
const LIST = `<?xml version="1.0"?><ListBucketResult><IsTruncated>true</IsTruncated><Contents><Key>a &amp; b.txt</Key><Size>12</Size><LastModified>2026-12-07T10:00:00Z</LastModified></Contents><Contents><Key>logs/x.log</Key><Size>3</Size></Contents><CommonPrefixes><Prefix>logs/</Prefix></CommonPrefixes><NextContinuationToken>tok/1==</NextContinuationToken></ListBucketResult>`;

test("tags reads flat XML and survives missing closers", () => {
  assert.deepEqual(tags("<a>1</a><a>2</a>", "a"), ["1", "2"]);
  assert.deepEqual(tags("<a>1", "a"), []);
});

test("listObjects parses keys, sizes, folders and the next page token", async () => {
  const seen: string[] = [];
  const r = await listObjects({ creds, region: "eu01", fetchImpl: (async (u: URL, init: RequestInit) => { seen.push(String(u)); assert.match(String((init.headers as Record<string, string>).authorization), /^AWS4-HMAC-SHA256 /); return xml(LIST); }) as unknown as typeof fetch }, "my-bucket", { prefix: "logs/", delimiter: "/" });
  assert.deepEqual(r.objects.map((o) => o.key), ["a & b.txt", "logs/x.log"]);
  assert.deepEqual(r.prefixes, ["logs/"]);
  assert.equal(r.nextToken, "tok/1==");
  assert.match(seen[0], /^https:\/\/object\.storage\.eu01\.onstackit\.cloud\/my-bucket\?list-type=2/);
});

test("loadS3Credentials: env, key file, and a clear message when missing", () => {
  assert.deepEqual(loadS3Credentials({ STACKIT_S3_ACCESS_KEY_ID: "a", STACKIT_S3_SECRET_ACCESS_KEY: "b" }), { accessKeyId: "a", secretAccessKey: "b" });
  assert.deepEqual(loadS3Credentials({ STACKIT_S3_CREDENTIALS_FILE: "/f" }, () => '{"accessKey":"x","secretAccessKey":"y"}'), { accessKeyId: "x", secretAccessKey: "y" });
  assert.throws(() => loadS3Credentials({}), /No object storage keys/);
  assert.throws(() => loadS3Credentials({ STACKIT_S3_CREDENTIALS_FILE: "/f" }, () => "{}"), /needs accessKey/);
});

async function tool(responses: Response[]) {
  const sent: { method: string; url: string }[] = [];
  const fetchImpl = (async (u: URL, init: RequestInit) => (sent.push({ method: String(init.method), url: String(u) }), responses.shift() ?? xml(""))) as unknown as typeof fetch;
  const server = createServer({ tokens: { kind: "stackit-cli", token: async () => "a.b.c" }, env: { STACKIT_S3_ACCESS_KEY_ID: "AK", STACKIT_S3_SECRET_ACCESS_KEY: "SK" }, fetchImpl });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (args: Record<string, unknown>) => {
    const r = (await client.callTool({ name: "stackit_object_storage", arguments: args })) as { content: { text: string }[]; isError?: boolean };
    return { text: r.content[0].text, isError: r.isError === true };
  };
  return { call, sent };
}

test("upload previews first, then sends exactly the confirmed file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "up-"));
  const file = join(dir, "report.csv");
  writeFileSync(file, "a,b\n1,2\n");
  const { call, sent } = await tool([new Response("", { status: 200, headers: { etag: '"abc"' } })]);
  const preview = await call({ action: "upload", bucket: "b1", key: "in/report.csv", file });
  assert.equal(sent.length, 0);
  const token = (JSON.parse(preview.text) as { confirm_token: string }).confirm_token;
  const wrongKey = await call({ action: "upload", bucket: "b1", key: "elsewhere.csv", file, confirm: true, confirm_token: token });
  assert.equal(wrongKey.isError, true);
  const done = await call({ action: "upload", bucket: "b1", key: "in/report.csv", file, confirm: true, confirm_token: token });
  assert.equal(done.isError, false);
  assert.deepEqual(sent.map((s) => s.method), ["PUT"]);
  assert.match(sent[0].url, /\/b1\/in\/report\.csv$/);
  rmSync(dir, { recursive: true, force: true });
});

test("files in key folders are never uploaded, and S3 errors are readable", async () => {
  const { call, sent } = await tool([new Response("<Error><Code>NoSuchBucket</Code><Message>The specified bucket does not exist</Message></Error>", { status: 404 })]);
  const ssh = await call({ action: "upload", bucket: "b1", key: "k", file: join(homedir(), ".ssh", "id_ed25519") });
  assert.equal(ssh.isError, true);
  assert.match(ssh.text, /Refusing/);
  const missing = await call({ action: "list", bucket: "nope" });
  assert.equal(missing.isError, true);
  assert.match(missing.text, /NoSuchBucket \(The specified bucket does not exist\)/);
  assert.equal(sent.length, 1);
});

import { readFileSync } from "node:fs";
import { objectPath, signV4, type S3Credentials } from "./sigv4.js";

export class S3Error extends Error {}

export const s3Endpoint = (region: string) => `https://object.storage.${region}.onstackit.cloud`;

/** Keys come from the environment or a JSON key file, never from the chat. */
export function loadS3Credentials(env: NodeJS.ProcessEnv = process.env, read = (p: string) => readFileSync(p, "utf8")): S3Credentials {
  if (env.STACKIT_S3_ACCESS_KEY_ID && env.STACKIT_S3_SECRET_ACCESS_KEY)
    return { accessKeyId: env.STACKIT_S3_ACCESS_KEY_ID, secretAccessKey: env.STACKIT_S3_SECRET_ACCESS_KEY };
  if (env.STACKIT_S3_CREDENTIALS_FILE) {
    let raw: { accessKey?: string; accessKeyId?: string; secretAccessKey?: string };
    try {
      raw = JSON.parse(read(env.STACKIT_S3_CREDENTIALS_FILE));
    } catch {
      throw new S3Error(`Cannot read STACKIT_S3_CREDENTIALS_FILE (${env.STACKIT_S3_CREDENTIALS_FILE}).`);
    }
    const id = raw.accessKeyId ?? raw.accessKey;
    if (id && raw.secretAccessKey) return { accessKeyId: id, secretAccessKey: raw.secretAccessKey };
    throw new S3Error("STACKIT_S3_CREDENTIALS_FILE needs accessKey (or accessKeyId) and secretAccessKey.");
  }
  throw new S3Error(
    "No object storage keys. Create them with stackit_call (search 'object storage access key'), then set STACKIT_S3_ACCESS_KEY_ID and STACKIT_S3_SECRET_ACCESS_KEY, or STACKIT_S3_CREDENTIALS_FILE pointing to the saved JSON.",
  );
}

export interface S3Deps {
  creds: S3Credentials;
  region: string;
  fetchImpl?: typeof fetch;
  endpoint?: string;
}

async function send(deps: S3Deps, method: string, path: string, query: Record<string, string> = {}, body?: Uint8Array) {
  const url = new URL((deps.endpoint ?? s3Endpoint(deps.region)) + path);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  const headers = signV4({ method, url, body, region: deps.region }, deps.creds);
  delete headers.host; // fetch sets Host from the URL itself
  return (deps.fetchImpl ?? fetch)(url, { method, headers, body, signal: AbortSignal.timeout(120_000) });
}

/** All text between <name> and </name>, in order. S3 list answers are flat enough for this. */
export function tags(xml: string, name: string): string[] {
  const open = `<${name}>`;
  const close = `</${name}>`;
  const out: string[] = [];
  let from = 0;
  for (;;) {
    const start = xml.indexOf(open, from);
    if (start < 0) return out;
    const end = xml.indexOf(close, start + open.length);
    if (end < 0) return out;
    out.push(xml.slice(start + open.length, end));
    from = end + close.length;
  }
}

const unescapeXml = (s: string) => s.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&apos;", "'").replaceAll("&amp;", "&");

async function failure(res: Response, what: string): Promise<S3Error> {
  const xml = await res.text();
  const code = tags(xml, "Code")[0];
  const msg = tags(xml, "Message")[0];
  return new S3Error(`${what} failed: HTTP ${res.status}${code ? ` ${code}` : ""}${msg ? ` (${msg})` : ""}.`);
}

export interface ListResult {
  objects: { key: string; size: number; lastModified?: string }[];
  prefixes: string[];
  nextToken?: string;
}

export async function listObjects(deps: S3Deps, bucket: string, opts: { prefix?: string; delimiter?: string; token?: string; max?: number } = {}): Promise<ListResult> {
  const q: Record<string, string> = { "list-type": "2", "max-keys": String(opts.max ?? 200) };
  if (opts.prefix) q.prefix = opts.prefix;
  if (opts.delimiter) q.delimiter = opts.delimiter;
  if (opts.token) q["continuation-token"] = opts.token;
  const res = await send(deps, "GET", objectPath(bucket), q);
  if (!res.ok) throw await failure(res, `Listing ${bucket}`);
  const xml = await res.text();
  const objects = tags(xml, "Contents").map((c) => ({ key: unescapeXml(tags(c, "Key")[0] ?? ""), size: Number(tags(c, "Size")[0] ?? 0), lastModified: tags(c, "LastModified")[0] }));
  const prefixes = tags(xml, "CommonPrefixes").map((p) => unescapeXml(tags(p, "Prefix")[0] ?? ""));
  const truncated = tags(xml, "IsTruncated")[0] === "true";
  const next = unescapeXml(tags(xml, "NextContinuationToken")[0] ?? "");
  return { objects, prefixes, nextToken: truncated && next ? next : undefined };
}

export async function getObject(deps: S3Deps, bucket: string, key: string): Promise<Uint8Array> {
  const res = await send(deps, "GET", objectPath(bucket, key));
  if (!res.ok) throw await failure(res, `Downloading ${key}`);
  return new Uint8Array(await res.arrayBuffer());
}

export async function putObject(deps: S3Deps, bucket: string, key: string, body: Uint8Array): Promise<{ etag?: string }> {
  const res = await send(deps, "PUT", objectPath(bucket, key), {}, body);
  if (!res.ok) throw await failure(res, `Uploading ${key}`);
  return { etag: res.headers.get("etag") ?? undefined };
}

export async function deleteObject(deps: S3Deps, bucket: string, key: string): Promise<void> {
  const res = await send(deps, "DELETE", objectPath(bucket, key));
  if (!res.ok && res.status !== 404) throw await failure(res, `Deleting ${key}`);
}

import { createPrivateKey, createSign, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { findCli } from "../setup/cli-install.js";

/** Where STACKIT exchanges a signed service-account assertion for an access token. */
export const TOKEN_URL = "https://service-account.api.stackit.cloud/token";
/** Refresh a token this long before it expires. */
const LEEWAY_MS = 60_000;

export class AuthError extends Error {}

export interface ServiceAccountKey {
  id?: string;
  credentials: { kid: string; iss: string; sub: string; aud: string; privateKey?: string };
}

export interface TokenSource {
  readonly kind: "service-account" | "stackit-cli";
  token(signal?: AbortSignal): Promise<string>;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

/** Decodes the exp claim of a JWT without verifying it, only to know when to refresh. */
export function jwtExpiryMs(jwt: string): number | undefined {
  const part = jwt.split(".")[1];
  if (!part) return undefined;
  try {
    const exp = JSON.parse(Buffer.from(part, "base64url").toString("utf8")).exp;
    return typeof exp === "number" ? exp * 1000 : undefined;
  } catch {
    return undefined;
  }
}

/** The RS512 self-signed assertion STACKIT's key flow expects (same claims as the official Go SDK). */
export function signAssertion(key: ServiceAccountKey, privateKeyPem: string, now = Date.now()): string {
  const c = key.credentials;
  const header = { alg: "RS512", typ: "JWT", kid: c.kid };
  const iat = Math.floor(now / 1000);
  const claims = { iss: c.iss, sub: c.sub, aud: c.aud, jti: randomUUID(), iat, exp: iat + 3600 };
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  const signature = createSign("RSA-SHA512").update(input).sign(createPrivateKey(privateKeyPem));
  return `${input}.${b64url(signature)}`;
}

export function parseKey(raw: string, source: string): ServiceAccountKey {
  let key: ServiceAccountKey;
  try {
    key = JSON.parse(raw);
  } catch {
    throw new AuthError(`${source} is not valid JSON. Download the service account key again from the STACKIT portal.`);
  }
  const c = key?.credentials;
  if (!c || !c.kid || !c.iss || !c.sub || !c.aud)
    throw new AuthError(`${source} is not a STACKIT service account key (credentials.kid/iss/sub/aud missing).`);
  return key;
}

/** Lets parallel callers share one in-flight fetch. A failure is not kept, so the next call retries. */
function singleFlight(fetchToken: (signal?: AbortSignal) => Promise<string>): (signal?: AbortSignal) => Promise<string> {
  let inFlight: Promise<string> | undefined;
  return (signal) => (inFlight ??= fetchToken(signal).finally(() => (inFlight = undefined)));
}

type Fetch = typeof fetch;

export class ServiceAccountSource implements TokenSource {
  readonly kind = "service-account" as const;
  private cached?: { token: string; expires: number };
  constructor(
    private readonly key: ServiceAccountKey,
    private readonly privateKeyPem: string,
    private readonly fetchImpl: Fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  private readonly fetchShared = singleFlight((signal) => this.exchange(signal));

  async token(signal?: AbortSignal): Promise<string> {
    if (this.cached && this.cached.expires - LEEWAY_MS > this.now()) return this.cached.token;
    return this.fetchShared(signal);
  }

  private async exchange(signal?: AbortSignal): Promise<string> {
    const body = new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: signAssertion(this.key, this.privateKeyPem, this.now()),
    });
    let res: Response;
    try {
      res = await this.fetchImpl(TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
        signal: signal ?? AbortSignal.timeout(15_000),
      });
    } catch (e) {
      throw new AuthError(`Could not reach the STACKIT token service: ${e instanceof Error ? e.message : String(e)}`);
    }
    const text = await res.text();
    if (!res.ok) {
      const hint = /kid .* not found/i.test(text) ? " The key was deleted or rotated in the portal; create a new one." : "";
      throw new AuthError(`STACKIT rejected the service account key (HTTP ${res.status}).${hint}`);
    }
    let token: unknown;
    try {
      token = JSON.parse(text).access_token;
    } catch {
      token = undefined;
    }
    if (typeof token !== "string" || !token) throw new AuthError("The STACKIT token service answered without an access token.");
    this.cached = { token, expires: jwtExpiryMs(token) ?? this.now() + 5 * 60_000 };
    return token;
  }
}

export type Exec = (cmd: string, args: string[], signal?: AbortSignal) => Promise<string>;

const realExec: Exec = (cmd, args, signal) =>
  new Promise((resolve, reject) =>
    execFile(cmd, args, { timeout: 20_000, signal, maxBuffer: 1 << 20 }, (err, stdout, stderr) =>
      err ? reject(Object.assign(err, { stderr: String(stderr) })) : resolve(String(stdout)),
    ),
  );

export const LOGIN_HINT = "Call the stackit_setup tool with action \"login\" (it installs the STACKIT CLI if needed and opens the browser sign-in), or run `npx stackit-mcp setup` in a terminal. Machines can set STACKIT_SERVICE_ACCOUNT_KEY_PATH instead.";

/** Borrows the access token of the user's own STACKIT CLI login. The CLI refreshes it itself. */
export class CliSource implements TokenSource {
  readonly kind = "stackit-cli" as const;
  private cached?: { token: string; expires: number };
  constructor(
    /** A fixed path, or a lookup that finds the CLI on PATH or the copy this MCP installed. */
    private readonly bin: string | (() => Promise<string | undefined>) = "stackit",
    private readonly exec: Exec = realExec,
    private readonly now: () => number = Date.now,
  ) {}

  private readonly fetchShared = singleFlight((signal) => this.fromCli(signal));

  async token(signal?: AbortSignal): Promise<string> {
    if (this.cached && this.cached.expires - LEEWAY_MS > this.now()) return this.cached.token;
    return this.fetchShared(signal);
  }

  private async fromCli(signal?: AbortSignal): Promise<string> {
    const bin = typeof this.bin === "string" ? this.bin : await this.bin();
    if (!bin) throw new AuthError(`The STACKIT CLI is not installed. ${LOGIN_HINT}`);
    let out: string;
    try {
      out = await this.exec(bin, ["auth", "get-access-token", "--output-format", "json"], signal);
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "ENOENT") throw new AuthError(`The STACKIT CLI is not installed. ${LOGIN_HINT}`);
      throw new AuthError(`No active STACKIT CLI session. ${LOGIN_HINT}`);
    }
    let token: unknown;
    try {
      token = JSON.parse(out).access_token;
    } catch {
      token = out.trim();
    }
    if (typeof token !== "string" || token.split(".").length !== 3) throw new AuthError(`The STACKIT CLI returned no usable token. ${LOGIN_HINT}`);
    this.cached = { token, expires: jwtExpiryMs(token) ?? this.now() + 60_000 };
    return token;
  }
}

export interface ResolveOptions {
  env?: NodeJS.ProcessEnv;
  readFile?: (path: string) => string;
  exec?: Exec;
  fetchImpl?: Fetch;
}

/** Service account key if configured, otherwise the user's STACKIT CLI login. */
export function resolveTokenSource(opts: ResolveOptions = {}): TokenSource {
  const env = opts.env ?? process.env;
  const read = opts.readFile ?? ((p: string) => readFileSync(p, "utf8"));
  const keyPath = env.STACKIT_SERVICE_ACCOUNT_KEY_PATH;
  const keyInline = env.STACKIT_SERVICE_ACCOUNT_KEY;
  if (keyPath || keyInline) {
    const source = keyPath ? `STACKIT_SERVICE_ACCOUNT_KEY_PATH (${keyPath})` : "STACKIT_SERVICE_ACCOUNT_KEY";
    let raw: string;
    try {
      raw = keyInline ?? read(keyPath!);
    } catch {
      throw new AuthError(`Cannot read the service account key at ${keyPath}.`);
    }
    const key = parseKey(raw, source);
    let pem = env.STACKIT_PRIVATE_KEY ?? key.credentials.privateKey;
    if (!pem && env.STACKIT_PRIVATE_KEY_PATH) pem = read(env.STACKIT_PRIVATE_KEY_PATH);
    if (!pem)
      throw new AuthError("The service account key has no private key. Create the key in the portal with a STACKIT-generated key pair, or set STACKIT_PRIVATE_KEY_PATH.");
    return new ServiceAccountSource(key, pem, opts.fetchImpl);
  }
  return new CliSource(opts.exec ? (env.STACKIT_CLI_PATH ?? "stackit") : () => findCli({ env }), opts.exec);
}

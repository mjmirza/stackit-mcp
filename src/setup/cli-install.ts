import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

/** Where the MCP keeps its own copy of the STACKIT CLI. A user folder, so no admin rights are needed. */
export const MANAGED_DIR = join(homedir(), ".stackit-mcp", "bin");
const RELEASES = "https://api.github.com/repos/stackitcloud/stackit-cli/releases/latest";
const DOWNLOAD = "https://github.com/stackitcloud/stackit-cli/releases/download";

export class InstallError extends Error {}

export interface Platform {
  os: NodeJS.Platform;
  arch: string;
}

/** The release archive name for this machine, e.g. stackit-cli_0.78.1_darwin_arm64.tar.gz. */
export function assetName(version: string, p: Platform): string {
  const os = p.os === "win32" ? "windows" : p.os;
  if (!["darwin", "linux", "windows", "freebsd"].includes(os)) throw new InstallError(`No STACKIT CLI build exists for ${p.os}.`);
  const arch = p.arch === "x64" ? "amd64" : p.arch === "ia32" ? "386" : p.arch === "arm64" ? "arm64" : undefined;
  if (!arch) throw new InstallError(`No STACKIT CLI build exists for ${p.arch}.`);
  return `stackit-cli_${version}_${os}_${arch}.${os === "windows" ? "zip" : "tar.gz"}`;
}

/** Reads the expected sha256 for one file from a goreleaser checksums.txt. */
export function expectedChecksum(checksums: string, file: string): string {
  for (const line of checksums.split(/\r?\n/)) {
    const [hash, name] = line.trim().split(/\s+/);
    if (name === file && /^[a-f0-9]{64}$/.test(hash ?? "")) return hash;
  }
  throw new InstallError(`STACKIT's checksum list has no entry for ${file}. Refusing to install an unverified download.`);
}

export const binaryName = (p: Platform) => (p.os === "win32" ? "stackit.exe" : "stackit");

type Run = (cmd: string, args: string[]) => Promise<string>;
const run: Run = (cmd, args) =>
  new Promise((resolve, reject) => execFile(cmd, args, { timeout: 120_000 }, (err, out) => (err ? reject(err) : resolve(String(out)))));

export interface FindDeps {
  env?: NodeJS.ProcessEnv;
  platform?: Platform;
  exists?: (path: string) => boolean;
  run?: Run;
}

/** STACKIT_CLI_PATH, then a CLI on PATH, then the copy this MCP installed. */
export async function findCli(deps: FindDeps = {}): Promise<string | undefined> {
  const env = deps.env ?? process.env;
  const p = deps.platform ?? { os: process.platform, arch: process.arch };
  const exists = deps.exists ?? existsSync;
  const exec = deps.run ?? run;
  if (env.STACKIT_CLI_PATH && exists(env.STACKIT_CLI_PATH)) return env.STACKIT_CLI_PATH;
  try {
    await exec(binaryName(p), ["--version"]);
    return binaryName(p);
  } catch {
    /* not on PATH */
  }
  const managed = join(MANAGED_DIR, binaryName(p));
  return exists(managed) ? managed : undefined;
}

export interface InstallDeps {
  fetchImpl?: typeof fetch;
  platform?: Platform;
  run?: Run;
  targetDir?: string;
}

async function download(fetchImpl: typeof fetch, url: string): Promise<Buffer> {
  const res = await fetchImpl(url, { redirect: "follow", signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new InstallError(`Download failed (HTTP ${res.status}) for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

/** Downloads the latest STACKIT CLI release, verifies its sha256 against STACKIT's list, and unpacks it. */
export async function installCli(deps: InstallDeps = {}): Promise<{ path: string; version: string }> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const p = deps.platform ?? { os: process.platform, arch: process.arch };
  const exec = deps.run ?? run;
  const target = deps.targetDir ?? MANAGED_DIR;
  const rel = await fetchImpl(RELEASES, { headers: { accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(30_000) });
  if (!rel.ok) throw new InstallError(`Could not look up the latest STACKIT CLI release (HTTP ${rel.status}).`);
  const tag = String(((await rel.json()) as { tag_name?: string }).tag_name ?? "");
  const version = tag.replace(/^v/, "");
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new InstallError(`Unexpected STACKIT CLI release tag "${tag}".`);
  const file = assetName(version, p);
  const sums = (await download(fetchImpl, `${DOWNLOAD}/${tag}/stackit-cli_${version}_checksums.txt`)).toString("utf8");
  const want = expectedChecksum(sums, file);
  const archive = await download(fetchImpl, `${DOWNLOAD}/${tag}/${file}`);
  const got = createHash("sha256").update(archive).digest("hex");
  if (got !== want) throw new InstallError(`Checksum mismatch for ${file} (expected ${want}, got ${got}). Nothing was installed.`);

  const work = mkdtempSync(join(tmpdir(), "stackit-cli-"));
  try {
    const archivePath = join(work, file);
    writeFileSync(archivePath, archive);
    // tar ships with macOS, Linux and Windows 10+, and unpacks both .tar.gz and .zip there.
    await exec("tar", ["-xf", archivePath, "-C", work]);
    const bin = join(work, binaryName(p));
    if (!existsSync(bin)) throw new InstallError(`The archive ${file} did not contain ${binaryName(p)}.`);
    mkdirSync(target, { recursive: true });
    const dest = join(target, binaryName(p));
    // A copy, not a rename: the temp folder and the home folder can be on different disks.
    copyFileSync(bin, dest);
    if (p.os !== "win32") chmodSync(dest, 0o755);
    return { path: dest, version };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

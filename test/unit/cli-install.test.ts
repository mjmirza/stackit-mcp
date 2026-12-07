import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assetName, expectedChecksum, findCli, installCli, InstallError } from "../../src/setup/cli-install.js";

test("assetName matches STACKIT's release file names", () => {
  assert.equal(assetName("0.78.1", { os: "darwin", arch: "arm64" }), "stackit-cli_0.78.1_darwin_arm64.tar.gz");
  assert.equal(assetName("0.78.1", { os: "linux", arch: "x64" }), "stackit-cli_0.78.1_linux_amd64.tar.gz");
  assert.equal(assetName("0.78.1", { os: "win32", arch: "x64" }), "stackit-cli_0.78.1_windows_amd64.zip");
  assert.throws(() => assetName("1.0.0", { os: "aix", arch: "x64" }), InstallError);
  assert.throws(() => assetName("1.0.0", { os: "linux", arch: "mips" }), InstallError);
});

test("expectedChecksum finds the exact file and refuses a missing entry", () => {
  const h = "a".repeat(64);
  const list = `${"b".repeat(64)}  stackit-cli_1_linux_amd64.tar.gz\n${h}  stackit-cli_1_darwin_arm64.tar.gz\n`;
  assert.equal(expectedChecksum(list, "stackit-cli_1_darwin_arm64.tar.gz"), h);
  assert.throws(() => expectedChecksum(list, "stackit-cli_1_windows_amd64.zip"), /Refusing to install an unverified/);
  assert.throws(() => expectedChecksum("nothex  stackit-cli_1_darwin_arm64.tar.gz", "stackit-cli_1_darwin_arm64.tar.gz"), InstallError);
});

test("a download whose checksum does not match is refused and nothing is installed", async () => {
  const target = mkdtempSync(join(tmpdir(), "cli-target-"));
  const archive = Buffer.from("tampered");
  const file = "stackit-cli_1.2.3_darwin_arm64.tar.gz";
  const sums = `${createHash("sha256").update("original").digest("hex")}  ${file}\n`;
  const fetchImpl = (async (url: string) => {
    if (url.includes("releases/latest")) return new Response(JSON.stringify({ tag_name: "v1.2.3" }), { status: 200 });
    if (url.endsWith("checksums.txt")) return new Response(sums, { status: 200 });
    return new Response(archive, { status: 200 });
  }) as unknown as typeof fetch;
  let unpacked = false;
  await assert.rejects(
    installCli({ fetchImpl, platform: { os: "darwin", arch: "arm64" }, targetDir: target, run: async () => ((unpacked = true), "") }),
    /Checksum mismatch/,
  );
  assert.equal(unpacked, false);
  rmSync(target, { recursive: true, force: true });
});

test("findCli prefers STACKIT_CLI_PATH, then PATH, then the managed copy", async () => {
  const yes = () => true;
  assert.equal(await findCli({ env: { STACKIT_CLI_PATH: "/opt/stackit" }, exists: yes, run: async () => "" }), "/opt/stackit");
  assert.equal(await findCli({ env: {}, platform: { os: "linux", arch: "x64" }, exists: () => false, run: async () => "v" }), "stackit");
  const managed = await findCli({ env: {}, platform: { os: "linux", arch: "x64" }, exists: (p) => p.includes(".stackit-mcp"), run: async () => { throw new Error("ENOENT"); } });
  assert.match(managed ?? "", /\.stackit-mcp/);
  assert.equal(await findCli({ env: {}, platform: { os: "linux", arch: "x64" }, exists: () => false, run: async () => { throw new Error("ENOENT"); } }), undefined);
});

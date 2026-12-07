// Installs the real STACKIT CLI into a throwaway folder and runs it. Usage: npx tsx test/live/install-probe.ts <dir>
import { execFileSync } from "node:child_process";
import { installCli } from "../../src/setup/cli-install.js";

const dir = process.argv[2];
if (!dir) throw new Error("Pass a target folder.");
const r = await installCli({ targetDir: dir });
console.log("installed", r.version, "at", r.path);
console.log(execFileSync(r.path, ["--version"]).toString().trim().replace(/\n/g, " | "));

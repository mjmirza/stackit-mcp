// Builds src/data/operations.json from specs/*.json. --check fails if the committed index is stale.
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildIndex } from "../src/spec/build.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const specDir = join(root, "specs");
const outFile = join(root, "src", "data", "operations.json");

if (!existsSync(specDir)) {
  console.error("No specs/ directory. Run: npm run specs");
  process.exit(1);
}
const commit = existsSync(join(root, "specs.lock")) ? readFileSync(join(root, "specs.lock"), "utf8").trim() : "unknown";
const files = readdirSync(specDir)
  .filter((f) => f.endsWith(".json"))
  .map((fileName) => ({ fileName, doc: JSON.parse(readFileSync(join(specDir, fileName), "utf8")) }));

const index = buildIndex(files, commit);
const json = JSON.stringify(index) + "\n";

if (process.argv.includes("--check")) {
  const current = existsSync(outFile) ? readFileSync(outFile, "utf8") : "";
  if (current !== json) {
    console.error("operations.json is stale. Run: npm run index");
    process.exit(1);
  }
  console.log("operations.json is current");
} else {
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, json);
}
const ops = index.operations;
const pref = ops.filter((o) => o.preferred);
console.log(`specs=${index.generatedFrom} services=${new Set(ops.map((o) => o.service)).size} operations=${ops.length} preferred=${pref.length} preferred_writes=${pref.filter((o) => o.write).length} bytes=${json.length}`);

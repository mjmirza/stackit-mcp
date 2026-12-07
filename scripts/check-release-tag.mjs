// Fails a release whose tag does not match package.json, so a wrong version is never published.
import { readFileSync } from "node:fs";
const version = JSON.parse(readFileSync("package.json", "utf8")).version;
const tag = (process.env.TAG ?? "").replace(/^v/, "");
if (tag !== version) {
  console.error(`Release tag ${process.env.TAG} does not match package.json version ${version}.`);
  process.exit(1);
}
console.log(`Tag matches version ${version}.`);

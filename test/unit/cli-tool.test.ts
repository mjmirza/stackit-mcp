import { test } from "node:test";
import assert from "node:assert/strict";
import { planCli } from "../../src/tools/cli.js";

const P = "11111111-1111-1111-1111-111111111111";

test("list and describe run as reads with JSON output and the default project", () => {
  assert.deepEqual(planCli(["server", "list"], { projectId: P }), { kind: "read", args: ["server", "list", "--project-id", P, "--output-format", "json"] });
  assert.deepEqual(planCli(["ske", "cluster", "describe", "c1", "-o", "yaml"], {}), { kind: "read", args: ["ske", "cluster", "describe", "c1", "-o", "yaml"] });
});

test("anything else is a write that needs a preview", () => {
  assert.equal(planCli(["ske", "kubeconfig", "create", "c1", "--login"], {}).kind, "write");
  assert.equal(planCli(["server", "delete", "s1"], {}).kind, "write");
});

test("sign-in, config, raw curl and -y are refused", () => {
  for (const args of [["auth", "get-access-token"], ["config", "set", "--project-id", "x"], ["curl", "https://x"], ["server", "delete", "s1", "-y"], ["--help"]])
    assert.equal(planCli(args, {}).kind, "refused", args.join(" "));
});

test("the project lock applies to CLI commands too, in every flag spelling", () => {
  const lock = { allowedProjects: [P] };
  assert.equal(planCli(["server", "list"], lock).kind, "refused", "no project at all is not allowed under a lock");
  assert.equal(planCli(["server", "list", "--project-id", "other"], lock).kind, "refused");
  assert.equal(planCli(["server", "list", "-p", "other"], lock).kind, "refused");
  assert.equal(planCli(["server", "list", "--project-id=other"], lock).kind, "refused");
  assert.equal(planCli(["server", "list", "-p", P], lock).kind, "read");
});

test("an argument that looks like a verb does not turn a delete into a read", () => {
  assert.equal(planCli(["dns", "zone", "delete", "list"], {}).kind, "write");
  assert.equal(planCli(["mystery", "thing"], {}).kind, "write", "unknown verbs need a preview");
});

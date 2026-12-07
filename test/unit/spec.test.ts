import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { buildIndex, maturityOf, parseFileName, preferredVersion, stripExamples } from "../../src/spec/build.js";
import { deref } from "../../src/spec/deref.js";
import index from "../../src/data/operations.json" with { type: "json" };
import type { OperationIndex } from "../../src/spec/types.js";

const ops = (index as OperationIndex).operations;

const version = fc
  .tuple(fc.integer({ min: 0, max: 9 }), fc.constantFrom("", "alpha", "beta"), fc.option(fc.integer({ min: 1, max: 9 }), { nil: undefined }))
  .map(([n, tag, sub]) => `v${n}${tag}${tag && sub !== undefined ? sub : ""}`);

test("preferredVersion is a member, order-independent and never beats stable with a pre-release", () => {
  fc.assert(
    fc.property(fc.uniqueArray(version, { minLength: 1, maxLength: 6 }), (vs) => {
      const p = preferredVersion(vs)!;
      assert.ok(vs.includes(p));
      assert.equal(preferredVersion([...vs].reverse()), p);
      if (vs.some((v) => maturityOf(v) === "stable")) assert.equal(maturityOf(p), "stable");
    }),
  );
});

test("known STACKIT version orderings", () => {
  assert.equal(preferredVersion(["v1", "v2beta1", "v2", "v2alpha1"]), "v2");
  assert.equal(preferredVersion(["v3beta1", "v3beta2", "v2"]), "v2");
  assert.equal(preferredVersion(["v1alpha", "v1beta"]), "v1beta");
  assert.equal(preferredVersion(["v1beta1", "v1", "v1alpha1"]), "v1");
});

test("parseFileName accepts real names and rejects others", () => {
  assert.deepEqual(parseFileName("postgres-flex_v3_postgres-flex.json"), { service: "postgres-flex", version: "v3" });
  assert.deepEqual(parseFileName("iaas_v2beta1_iaas.json"), { service: "iaas", version: "v2beta1" });
  assert.equal(parseFileName("README.md"), undefined);
  assert.equal(parseFileName("../etc_v1_x.json"), undefined);
});

test("deref always terminates, even on self-referencing schemas", () => {
  const doc = { components: { schemas: { A: { properties: { a: { $ref: "#/components/schemas/A" } } } } } };
  const out = JSON.stringify(deref({ $ref: "#/components/schemas/A" }, doc));
  assert.ok(out.includes('"$ref":"A"'));
});

test("deref never pollutes the object prototype", () => {
  deref(JSON.parse('{"__proto__":{"polluted":true}}'), {});
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test("built index: unique ids, path params declared, one preferred version per service", () => {
  const ids = new Set(ops.map((o) => o.id));
  assert.equal(ids.size, ops.length);
  for (const o of ops) {
    for (const name of [...o.path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]))
      assert.ok(o.params.some((p) => p.in === "path" && p.name === name), `${o.id} misses path param ${name}`);
    assert.equal(o.write, o.method !== "get");
  }
  const pref = new Map<string, Set<string>>();
  for (const o of ops.filter((x) => x.preferred)) pref.set(o.service, (pref.get(o.service) ?? new Set()).add(o.version));
  for (const [s, v] of pref) assert.equal(v.size, 1, `${s} has several preferred versions`);
  assert.equal(pref.size, new Set(ops.map((o) => o.service)).size);
});

test("buildIndex disambiguates duplicate operation ids", () => {
  const doc = { paths: { "/a": { get: { operationId: "x" } }, "/b": { get: { operationId: "x" } } } };
  const out = buildIndex([{ fileName: "dns_v1_dns.json", doc }]);
  assert.deepEqual(out.operations.map((o) => o.id), ["dns.x", "dns.x_2"]);
});

test("the index carries no spec example values", () => {
  const json = JSON.stringify(ops);
  assert.ok(!/"(x-)?examples?":/.test(json), "an example key survived");
});

test("stripExamples keeps a property that is named example", () => {
  const out = stripExamples({ properties: { example: { type: "string", example: "x" } }, example: "y" }) as Record<string, any>;
  assert.deepEqual(out, { properties: { example: { type: "string" } } });
});

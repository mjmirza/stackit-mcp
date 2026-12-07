import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { objectPath, signV4, uriEncode } from "../../src/s3/sigv4.js";
import fixture from "../fixtures/sigv4-botocore.json" with { type: "json" };

const creds = { accessKeyId: "AKIDTESTKEY", secretAccessKey: "test/secret+key" };
const at = (d: string) => new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${d.slice(9, 11)}:${d.slice(11, 13)}:${d.slice(13, 15)}Z`);

test("signatures are byte-identical to botocore for every recorded vector", () => {
  for (const v of fixture.vectors) {
    const h = signV4({ method: v.method, url: new URL(v.url), body: v.body, region: "eu01", now: at(v.amzDate) }, creds);
    assert.equal(h.authorization.split("Signature=")[1], v.signature, `${v.method} ${v.url}`);
    assert.match(h.authorization, new RegExp(`SignedHeaders=${v.signedHeaders},`));
  }
});

test("objectPath encodes each key once: decoding it gives back the key, and it never contains a raw reserved character", () => {
  fc.assert(
    fc.property(fc.string({ minLength: 1 }), (key) => {
      const p = objectPath("b", key);
      assert.equal(decodeURIComponent(p.slice("/b/".length)), key);
      assert.ok(!/[ ?#&=+()!*'"<>[\]{}|\\^`%](?![0-9A-F]{2})/.test(p.replace(/%[0-9A-F]{2}/g, "")), p);
    }),
  );
});

test("uriEncode keeps only unreserved characters", () => {
  assert.equal(uriEncode("a b+c~d/e", true), "a%20b%2Bc~d/e");
  assert.equal(uriEncode("a/b", false), "a%2Fb");
  assert.equal(uriEncode("ü", false), "%C3%BC");
});

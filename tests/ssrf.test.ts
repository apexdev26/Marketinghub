// Unit tests for the SSRF address classifier (no server needed): npx tsx --test tests/ssrf.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { isPrivateAddress } from "../lib/net/safe-fetch";

test("private / reserved addresses are blocked in every notation", () => {
  for (const a of [
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1",
    "::", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::7f00:1", "::127.0.0.1", "::ffff:a9fe:a9fe", "64:ff9b::7f00:1",
    "64:ff9b::a9fe:a9fe", "2002:7f00:1::", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1", "2001:db8::1",
    "0:0:0:0:0:ffff:127.0.0.1", "not-an-ip", "", "1.2.3", "::ffff:999.0.0.1",
  ]) assert.equal(isPrivateAddress(a), true, a);
});

test("public addresses are allowed", () => {
  for (const a of ["93.184.215.14", "8.8.8.8", "2606:2800:21f:cb07:6820:80da:af6b:8b2c", "::ffff:8.8.8.8", "2001:4860:4860::8888"]) {
    assert.equal(isPrivateAddress(a), false, a);
  }
});

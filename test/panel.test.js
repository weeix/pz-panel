import { test } from "node:test";
import assert from "node:assert/strict";
import { step } from "../src/idle.js";
import { allowed, seal, unseal, verifyDiscord } from "../src/auth.js";

const MIN = 60_000;
const T0 = 1_800_000_000_000;

// Feed one reading per minute; returns [minute, event] pairs.
function run(readings, skip = () => false) {
  let state = {};
  const events = [];
  readings.forEach((players, m) => {
    if (skip(m)) return;
    const r = step(state, players, T0 + m * MIN);
    state = r.state;
    if (r.event) events.push([m, r.event]);
  });
  return events;
}
const zeros = (n) => Array(n).fill(0);

test("empty for 30 minutes notifies once", () => {
  assert.deepEqual(run(zeros(120)), [[0, "ready"], [30, "idle"]]);
});

test("a player resets the timer", () => {
  assert.deepEqual(run([...zeros(29), 1, ...zeros(40)]), [[0, "ready"], [60, "idle"]]);
});

test("failed queries never count as empty", () => {
  assert.deepEqual(run([...zeros(20), ...Array(14).fill(null), ...zeros(20)]), [[0, "ready"], [34, "ready"]]);
});

test("one failed query does not announce ready again", () => {
  assert.deepEqual(run([2, null, 2, 2]), [[0, "ready"]]);
});

test("game silent for 15 minutes warns once", () => {
  assert.deepEqual(run(Array(40).fill(null)), [[15, "down"]]);
});

test("time without heartbeats does not count as empty", () => {
  assert.deepEqual(run(zeros(60), (m) => m > 10 && m < 40), [[0, "ready"], [40, "ready"]]);
});

test("session: valid, tampered, expired", async () => {
  const token = await seal({ name: "วี.x", exp: 100 }, "k");
  assert.equal((await unseal(token, "k", 50))?.name, "วี.x");
  assert.equal(await unseal(token, "other", 50), null);
  assert.equal(await unseal(token, "k", 100), null);
  assert.equal(await unseal(undefined, "k", 50), null);
});

test("discord signature", async () => {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const hex = (b) => Buffer.from(b).toString("hex");
  const pub = hex(await crypto.subtle.exportKey("raw", pair.publicKey));
  const sig = hex(await crypto.subtle.sign("Ed25519", pair.privateKey, Buffer.from("123{}")));
  const req = (s) => new Request("https://x", { headers: { "x-signature-ed25519": s, "x-signature-timestamp": "123" } });
  assert.equal(await verifyDiscord(req(sig), "{}", pub), true);
  assert.equal(await verifyDiscord(req(sig), "{ }", pub), false);
  assert.equal(await verifyDiscord(req(""), "{}", pub), false);
});

test("role check", () => {
  assert.equal(allowed(["1"], "1", "9"), true);
  assert.equal(allowed([], "1", "9"), false);
  assert.equal(allowed([], "9", "9"), true);
});

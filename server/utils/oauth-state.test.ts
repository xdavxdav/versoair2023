import assert from "node:assert/strict";
import test from "node:test";
import {
  createOAuthState,
  OAUTH_STATE_TTL_MS,
  verifyOAuthState,
} from "./oauth-state";

const SECRET = "unit-test-secret-0123456789abcdef";
const NOW = 1_700_000_000_000;

test("a state round-trips with its provider and redirect", () => {
  const state = createOAuthState(
    SECRET,
    { provider: "google", redirect: "/blog" },
    NOW,
  );
  assert.deepEqual(verifyOAuthState(SECRET, state, "google", NOW + 1000), {
    redirect: "/blog",
  });
});

test("a state without a redirect verifies with no redirect", () => {
  const state = createOAuthState(SECRET, { provider: "google" }, NOW);
  assert.deepEqual(verifyOAuthState(SECRET, state, "google", NOW), {
    redirect: undefined,
  });
});

test("each state is unique", () => {
  const a = createOAuthState(SECRET, { provider: "google" }, NOW);
  const b = createOAuthState(SECRET, { provider: "google" }, NOW);
  assert.notEqual(a, b);
});

test("a state for another provider is rejected", () => {
  const state = createOAuthState(SECRET, { provider: "google" }, NOW);
  assert.equal(verifyOAuthState(SECRET, state, "linkedin", NOW), null);
});

test("an expired or future-dated state is rejected", () => {
  const state = createOAuthState(SECRET, { provider: "google" }, NOW);
  assert.equal(
    verifyOAuthState(SECRET, state, "google", NOW + OAUTH_STATE_TTL_MS + 1),
    null,
  );
  assert.equal(
    verifyOAuthState(SECRET, state, "google", NOW - 5 * 60 * 1000),
    null,
  );
});

test("a tampered, re-signed or foreign state is rejected", () => {
  const state = createOAuthState(
    SECRET,
    { provider: "google", redirect: "/blog" },
    NOW,
  );
  const [body, signature] = state.split(".");
  const forgedBody = Buffer.from(
    JSON.stringify({ p: "google", r: "/geo-admin", n: "x", iat: NOW }),
  ).toString("base64url");

  assert.equal(verifyOAuthState(SECRET, `${forgedBody}.${signature}`, "google", NOW), null);
  assert.equal(verifyOAuthState(SECRET, `${body}.AAAA`, "google", NOW), null);
  assert.equal(verifyOAuthState("another-secret-value", state, "google", NOW), null);
});

test("malformed input is rejected without throwing", () => {
  for (const value of [undefined, null, 42, "", "abc", "a.b.c", "!!!.???"]) {
    assert.equal(verifyOAuthState(SECRET, value, "google", NOW), null);
  }
});

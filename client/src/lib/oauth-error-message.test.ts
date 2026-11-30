import assert from "node:assert/strict";
import test from "node:test";
import { describeOAuthError } from "./oauth-error-message";

test("known OAuth error codes become readable messages", () => {
  assert.equal(
    describeOAuthError("invalid_oauth_state"),
    "Your sign-in session expired. Please try signing in again.",
  );
  assert.doesNotMatch(describeOAuthError("token_exchange_failed"), /_/);
});

test("free-text errors keep their wording", () => {
  assert.equal(
    describeOAuthError("google sign-in was cancelled or failed"),
    "google sign-in was cancelled or failed",
  );
});

test("unknown codes fall back to spaced words", () => {
  assert.equal(describeOAuthError("something_new_broke"), "something new broke");
});

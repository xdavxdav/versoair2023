import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express from "express";

process.env.JWT_SECRET ||= "local-test-only-secret-0123456789abcdef";
process.env.DATABASE_URL ||= "postgres://u:p@127.0.0.1:1/test";
process.env.GOOGLE_CLIENT_ID = "test-client-id";
process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
process.env.VERSOAIR_URL = "https://app.example.test";
delete process.env.VITE_API_URL;
delete process.env.OAUTH_ENABLED_PROVIDERS;

const realFetch = globalThis.fetch;

async function startServer() {
  const { default: oauthRouter } = await import("./oauth");
  const { createOAuthState } = await import("../utils/oauth-state");
  const app = express();
  app.use("/auth", oauthRouter);
  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    createOAuthState,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function get(url: string): Promise<{ status: number; location: string }> {
  const res = await realFetch(url, { redirect: "manual" });
  return { status: res.status, location: res.headers.get("location") ?? "" };
}

function stubGoogleTokenEndpoint() {
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = typeof input === "string" ? input : String(input?.url ?? input);
    if (url.startsWith("https://oauth2.googleapis.com/")) {
      return new Response("{}", { status: 400 });
    }
    return realFetch(input, init);
  }) as typeof fetch;
}

test("the state issued at sign-in start is accepted by the callback", async (t) => {
  const server = await startServer();
  stubGoogleTokenEndpoint();
  t.after(async () => {
    globalThis.fetch = realFetch;
    await server.close();
  });

  const start = await get(`${server.origin}/auth/oauth/google?redirect=/blog`);
  assert.equal(start.status, 302);
  const state = new URL(start.location).searchParams.get("state");
  assert.ok(state);

  const callback = await get(
    `${server.origin}/auth/oauth/google/callback?code=abc&state=${encodeURIComponent(state)}`,
  );
  // Past the state check; the stubbed Google token exchange is what fails.
  assert.match(callback.location, /error=token_exchange_failed$/);
});

test("a state minted by another instance is accepted (no per-process memory)", async (t) => {
  const server = await startServer();
  stubGoogleTokenEndpoint();
  t.after(async () => {
    globalThis.fetch = realFetch;
    await server.close();
  });

  const state = server.createOAuthState(process.env.JWT_SECRET!, {
    provider: "google",
  });
  const callback = await get(
    `${server.origin}/auth/oauth/google/callback?code=abc&state=${encodeURIComponent(state)}`,
  );
  assert.match(callback.location, /error=token_exchange_failed$/);
});

test("a forged or foreign-provider state is rejected", async (t) => {
  const server = await startServer();
  t.after(() => server.close());

  const forged = await get(
    `${server.origin}/auth/oauth/google/callback?code=abc&state=forged.value`,
  );
  assert.match(forged.location, /error=invalid_oauth_state$/);

  const linkedinState = server.createOAuthState(process.env.JWT_SECRET!, {
    provider: "linkedin",
  });
  const wrongProvider = await get(
    `${server.origin}/auth/oauth/google/callback?code=abc&state=${encodeURIComponent(linkedinState)}`,
  );
  assert.match(wrongProvider.location, /error=invalid_oauth_state$/);
});

import crypto from "crypto";

export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const CLOCK_SKEW_MS = 60 * 1000;

export interface OAuthStatePayload {
  provider: string;
  redirect?: string;
}

interface SignedStateBody {
  p: string;
  r?: string;
  n: string;
  iat: number;
}

// Domain-separated key so a state value can never double as a session token.
function stateKey(secret: string): Buffer {
  return crypto
    .createHmac("sha256", secret)
    .update("versoair:oauth-state:v1")
    .digest();
}

function sign(body: string, secret: string): string {
  return crypto
    .createHmac("sha256", stateKey(secret))
    .update(body)
    .digest("base64url");
}

/**
 * The state lives in the signed value itself rather than in process memory, so
 * it survives redeploys, free-tier sleep and multiple instances between the
 * redirect to the provider and the callback.
 */
export function createOAuthState(
  secret: string,
  payload: OAuthStatePayload,
  now: number = Date.now(),
): string {
  const body: SignedStateBody = {
    p: payload.provider,
    n: crypto.randomBytes(16).toString("hex"),
    iat: now,
  };
  if (payload.redirect) body.r = payload.redirect;

  const encoded = Buffer.from(JSON.stringify(body)).toString("base64url");
  return `${encoded}.${sign(encoded, secret)}`;
}

export function verifyOAuthState(
  secret: string,
  state: unknown,
  expectedProvider: string,
  now: number = Date.now(),
): { redirect?: string } | null {
  if (typeof state !== "string") return null;

  const parts = state.split(".");
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;

  const expected = Buffer.from(sign(encoded, secret));
  const received = Buffer.from(signature);
  if (
    received.length !== expected.length ||
    !crypto.timingSafeEqual(received, expected)
  ) {
    return null;
  }

  let body: Partial<SignedStateBody>;
  try {
    body = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return null;
  }

  if (body.p !== expectedProvider) return null;
  if (typeof body.iat !== "number") return null;
  if (now - body.iat > OAUTH_STATE_TTL_MS) return null;
  if (body.iat - now > CLOCK_SKEW_MS) return null;

  return { redirect: typeof body.r === "string" ? body.r : undefined };
}

import { Router, Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { z } from "zod";
import { eq, and, or, sql, inArray } from "drizzle-orm";
import { db } from "../db";
import * as schema from "@shared/schema";
import { asyncHandler } from "../middleware/asyncHandler";
import {
  commercialSubscriptionsEnabled,
  freeTrialsEnabled,
  rejectUnavailableTrial,
} from "../utils/commercial-gates";
import { requireAuth, requireOwner, isOwner } from "../middleware/auth";
import { ownerRoleMutationError } from "@shared/owner-access";
import { issueAdminElevation, clearAdminElevation, hasAdminElevation } from "../middleware/admin-elevation";
import {
  loginLimiter,
  registerLimiter,
  forgotPasswordLimiter,
} from "../middleware/rate-limiter";
import {
  sendPasswordResetEmail,
  sendVerificationEmail,
  sendEmail,
} from "../services/email-service";
import { computeUserCapabilities } from "./capabilities";
import { generateArtistCode } from "../utils/artist-code";
import { isUniqueConstraintViolation } from "../utils/postgres-errors";
import geoAdminAccessRouter from "./geoadmin-access";
import { getAdminGateLockout } from "../services/admin-gate-policy";
import {
  hashGeoAdminAccessCode,
  matchGeoAdminStaffCode,
} from "../services/geoadmin-staff-codes";
import {
  isValidTotpSecret,
  verifyTotpCode,
} from "../services/totp";
import { revokeSessionForLogout } from "../utils/logout-session";

const JWT_EXPIRES_IN = (process.env.JWT_EXPIRES_IN ||
  "7d") as jwt.SignOptions["expiresIn"];

/** True when there is no real display name: empty, equal to the username, or an auto-generated "word_1a2b" handle. */
function isPlaceholderName(name: unknown, username?: unknown): boolean {
  const n = typeof name === "string" ? name.trim() : "";
  if (!n) return true;
  if (typeof username === "string" && n.toLowerCase() === username.trim().toLowerCase()) return true;
  return /^[a-z]+_(?=[a-z0-9]*\d)[a-z0-9]{3,6}$/i.test(n);
}


const router = Router();

router.use(geoAdminAccessRouter);
router.use("/admin", requireOwner);
router.use("/tsr/whitelist", requireOwner);

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Check if an email is whitelisted as TSR (Technical Service Representative).
 * Returns true if found in tsr_whitelist with is_active = true.
 */
async function isTsrWhitelisted(email: string): Promise<boolean> {
  try {
    const result = await db.execute(
      sql`SELECT id FROM tsr_whitelist WHERE email = ${email.toLowerCase()} AND is_active = true LIMIT 1`,
    );
    return (result.rows?.length ?? 0) > 0;
  } catch {
    return false;
  }
}

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET environment variable is not set");
  return secret;
}

async function getAvailableRegistrationUsername(
  baseUsername: string,
  excluded: Set<string>,
) {
  const base = baseUsername.trim().toLowerCase().slice(0, 50) || "user";

  for (let suffix = 1; suffix <= 1000; suffix += 1) {
    const suffixText = suffix === 1 ? "" : `_${suffix}`;
    const candidate =
      base.slice(0, 50 - suffixText.length) + suffixText;
    if (excluded.has(candidate)) continue;

    const [existing] = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.username, candidate))
      .limit(1);

    if (!existing) return candidate;
  }

  throw new Error("Unable to allocate a unique registration username");
}

function getTokenFromRequest(req: Request): string | null {
  // 1. Try Authorization header (Bearer token)
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith("Bearer ")) return authHeader.substring(7);
  // 2. Try HttpOnly cookie
  if (req.cookies?.auth_token) return req.cookies.auth_token as string;
  return null;
}

function normalizeAccountRoleFromEmail(
  _email?: string,
  fallbackRole?: string,
): string {
  const normalizedRole = (fallbackRole || "").toLowerCase();

  if (
    [
      "admin",
      "moderator",
      "superuser",
      "tsr",
      "artist",
      "creator",
      "geo-admin",
      "contractor",
      "user",
    ].includes(normalizedRole)
  ) {
    return normalizedRole;
  }

  return normalizedRole || "user";
}

function setAuthCookie(
  res: Response,
  token: string,
  rememberMe?: boolean,
): void {
  res.cookie("auth_token", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    // Don't set domain — browser defaults to exact current host (works on any deployment)
    ...(rememberMe === undefined
      ? { maxAge: 7 * 24 * 60 * 60 * 1000 }
      : rememberMe
        ? { maxAge: 30 * 24 * 60 * 60 * 1000 }
        : {}),
    path: "/",
  });
}

// ─── Session management helpers ───────────────────────────────────────────────

/**
 * Hash a JWT to store in active_sessions (SHA-256, hex).
 * We never store the raw token server-side.
 */
function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * Parse a User-Agent string into a human-readable device label.
 */
function parseDevice(ua?: string): string {
  if (!ua) return "Unknown device";
  const browser =
    ua.match(
      /(Chrome|Firefox|Safari|Edge|Opera|MSIE|Trident)[\/\s]?([\d.]+)?/i,
    )?.[0] || "Browser";
  const os =
    ua
      .match(
        /(Windows|Mac OS X|Linux|Android|iPhone|iPad|iPod)[\/\s]?([\d._]+)?/i,
      )?.[0]
      ?.replace(/_/g, ".") || "OS";
  return `${browser} on ${os}`;
}

/**
 * Create a session record after successful login.
 * Optionally revokes all other sessions for the same user (single-session mode).
 */
async function createSession(
  userId: number | string,
  token: string,
  req: Request,
  opts: { revokeOthers?: boolean } = {},
): Promise<void> {
  try {
    const tHash = hashToken(token);
    const numericUserId =
      typeof userId === "string" ? parseInt(userId, 10) : userId;

    // Skip for test/gate users with id 0 or non-numeric ids
    if (isNaN(numericUserId) || numericUserId === 0) return;

    const device = parseDevice(req.headers["user-agent"]);
    const ip =
      (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() ||
      req.socket.remoteAddress ||
      null;

    // Decode JWT to get expiry
    const decoded = jwt.decode(token) as { exp?: number } | null;
    const expiresAt = decoded?.exp
      ? new Date(decoded.exp * 1000)
      : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    // Optionally revoke all other active sessions for this user
    if (opts.revokeOthers) {
      await db
        .update(schema.activeSessions)
        .set({
          isRevoked: true,
          revokedAt: new Date(),
          revokedReason: "new_login",
        })
        .where(
          and(
            eq(schema.activeSessions.userId, numericUserId),
            eq(schema.activeSessions.isRevoked, false),
          ),
        );
    }

    // Insert new session
    await db.insert(schema.activeSessions).values({
      userId: numericUserId,
      tokenHash: tHash,
      device,
      ip,
      country: null, // Could be enriched via IP lookup later
      city: null,
      isRevoked: false,
      expiresAt,
    });
  } catch (err) {
    // Non-fatal — log but don't block login
    console.warn("[SESSION] Failed to create session record:", err);
  }
}

/**
 * Revoke a session by token hash.
 */
async function revokeSessionByHash(
  tokenHash: string,
  reason: string,
): Promise<void> {
  await db
    .update(schema.activeSessions)
    .set({
      isRevoked: true,
      revokedAt: new Date(),
      revokedReason: reason,
    })
    .where(eq(schema.activeSessions.tokenHash, tokenHash));
}

/**
 * Check if a token is revoked.
 * Returns true if the session exists AND is revoked.
 * Returns false if not found (legacy tokens before session tracking) or not revoked.
 */
async function isTokenRevoked(token: string): Promise<boolean> {
  try {
    const tHash = hashToken(token);
    const [session] = await db
      .select({ isRevoked: schema.activeSessions.isRevoked })
      .from(schema.activeSessions)
      .where(eq(schema.activeSessions.tokenHash, tHash))
      .limit(1);
    // If no session record found, it's a legacy token — allow it through
    if (!session) return false;
    return session.isRevoked === true;
  } catch {
    // If active_sessions table doesn't exist yet, don't block
    return false;
  }
}

// ─── Validation schemas ───────────────────────────────────────────────────────

const loginSchema = z.object({
  email: z.string().email("Invalid email address").max(254),
  password: z.string().min(1, "Password is required").max(128),
  rememberMe: z.boolean().optional().default(false),
});

export const registerSchema = z.object({
  email: z.string().email("Invalid email address").max(254),
  username: z
    .string()
    .min(2, "Username must be at least 2 characters")
    .max(50)
    .optional(),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128)
    .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
    .regex(/[0-9]/, "Password must contain at least one number"),
  firstName: z.string().min(1).max(100).optional(),
  lastName: z.string().min(1).max(100).optional(),
  businessName: z.string().trim().max(200).optional(),
  accountType: z.enum(["general", "business_owner"]).default("general"),
  businessType: z.string().max(100).optional(),
  phone: z.string().max(30).optional(),
}).superRefine((value, context) => {
  if (value.accountType === "business_owner" && !value.businessName?.trim()) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["businessName"],
      message: "Business name is required for a Business Owner account",
    });
  }
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Invalid email address").max(254),
});

const resetPasswordSchema = z.object({
  token: z.string().min(1),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128)
    .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
    .regex(/[0-9]/, "Password must contain at least one number"),
});

// ─── Constants ────────────────────────────────────────────────────────────────

const SALT_ROUNDS = 12;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS =
  process.env.NODE_ENV === "production"
    ? 15 * 60 * 1000 // 15 minutes in production
    : 2 * 60 * 1000; // 2 minutes in development
const RESET_TOKEN_EXPIRY_MS = 60 * 60 * 1000; // 1 hour

// ─── Superadmin Passepartout ──────────────────────────────────────────────────
// This account bypasses verification checks and is never restricted
// SECURITY: Must be set via SUPERADMIN_EMAIL env var in production
const SUPERADMIN_EMAIL = process.env.SUPERADMIN_EMAIL || "";

/** Returns true if the given email is the superadmin passepartout account */
function isSuperadmin(email: string): boolean {
  // If no superadmin email is configured, no one can be superadmin via this check
  if (!SUPERADMIN_EMAIL) return false;
  return email.trim().toLowerCase() === SUPERADMIN_EMAIL.trim().toLowerCase();
}

// ─── Login MFA ────────────────────────────────────────────────────────────────
// The configured owner uses an authenticator app; other staff use email OTP.
const OTP_REQUIRED_ROLES = ["admin", "moderator", "superuser"];
const OTP_EXPIRY_MS = 10 * 60 * 1000; // 10 minutes

function generateOtpCode(): string {
  return String(crypto.randomInt(100000, 1000000)); // 6 digits, no leading-zero ambiguity
}

/**
 * Finish a successful authentication: issue the real session JWT, cookie,
 * session record, and the standard login response payload. Shared by the
 * normal password login path and the post-OTP-verification path.
 */
async function finishLogin(
  user: any,
  effectiveLoginRole: string,
  req: Request,
  res: Response,
  rememberMe?: boolean,
  ownerMfaVerified = false,
  geoAdminCodeVerified = false,
): Promise<void> {
  const token = jwt.sign(
    {
      userId: String(user.id),
      email: user.email,
      role: effectiveLoginRole,
      accountType: user.accountType || user.account_type || "general",
      subscriptionTier: user.subscription_tier || "free",
      ...(ownerMfaVerified ? { ownerMfa: true } : {}),
      ...(geoAdminCodeVerified
        ? { geoAdminCodeAuthenticated: true }
        : {}),
    },
    getJwtSecret(),
    { expiresIn: rememberMe ? "30d" : JWT_EXPIRES_IN },
  );

  setAuthCookie(res, token, rememberMe);
  await createSession(user.id, token, req, { revokeOthers: true });

  let capabilities: any = null;
  try {
    capabilities = await computeUserCapabilities(user.id);
  } catch (e) {
    console.warn("[AUTH] Could not compute capabilities on login:", e);
  }

  const displayName = user.display_name || null;

  res.json({
    success: true,
    token,
    needsDisplayName: isPlaceholderName(displayName, user.username),
    needsPasswordChange: !!user.must_change_password,
    user: {
      id: String(user.id),
      email: user.email,
      name: displayName || user.username || null,
      username: user.username || null,
      role: effectiveLoginRole,
      accountType: user.accountType || user.account_type || "general",
      subscriptionTier: user.subscription_tier || "free",
      subscriptionStatus: user.subscription_status || "active",
      trialTier: user.trial_tier || null,
      trialExpiresAt: user.trial_expires_at || null,
      portals: capabilities?.portals || ["general"],
      hasArtistProfile: capabilities?.hasArtistProfile || false,
      isContractor: capabilities?.isContractor || false,
    },
  });
}

// ─── Routes ───────────────────────────────────────────────────────────────────

/**
 * POST /auth/register
 * Create a new user account with hashed password
 */
router.post(
  "/register",
  registerLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ success: false, message: parsed.error.errors[0].message });
      return;
    }

    const {
      email,
      password,
      username,
      firstName,
      lastName,
      businessName,
      accountType,
      businessType,
      phone,
    } = parsed.data;

    const normalizedEmail = email.toLowerCase();
    const existing = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(sql`LOWER(${schema.users.email}) = ${normalizedEmail}`)
      .limit(1);

    if (existing.length > 0) {
      // Generic message to avoid user enumeration
      res.status(409).json({
        success: false,
        message: "An account with this email already exists",
      });
      return;
    }

    const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);
    const requestedUsername = username || normalizedEmail.split("@")[0];
    const attemptedUsernames = new Set<string>();
    let newUser:
      | { id: number; email: string; role: string | null }
      | undefined;
    let verificationToken = "";

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const derivedUsername = await getAvailableRegistrationUsername(
        requestedUsername,
        attemptedUsernames,
      );
      attemptedUsernames.add(derivedUsername);
      verificationToken = crypto.randomBytes(32).toString("hex");
      const tokenExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000);

      try {
        newUser = await db.transaction(async (tx) => {
          const [createdUser] = await tx
            .insert(schema.users)
            .values({
              email: normalizedEmail,
              username: derivedUsername,
              password: hashedPassword,
              role: "user",
              isVerified: false,
              accountType,
              businessName: businessName || null,
            })
            .returning({
              id: schema.users.id,
              email: schema.users.email,
              role: schema.users.role,
            });

          await tx.insert(schema.verificationTokens).values({
            userId: createdUser.id,
            token: verificationToken,
            type: "email_verification",
            expiresAt: tokenExpiry,
          });

          return createdUser;
        });
        break;
      } catch (error) {
        if (
          isUniqueConstraintViolation(error, [
            "users_email_unique",
            "users_email_key",
          ])
        ) {
          res.status(409).json({
            success: false,
            message: "An account with this email already exists",
          });
          return;
        }

        if (
          isUniqueConstraintViolation(error, [
            "users_username_unique",
            "users_username_key",
          ])
        ) {
          continue;
        }

        throw error;
      }
    }

    if (!newUser) {
      throw new Error("Unable to allocate a unique registration username");
    }

    // Await delivery so the response accurately tells the client whether email was sent.
    const emailSent = await sendVerificationEmail(
      normalizedEmail,
      verificationToken,
    );
    if (emailSent) {
      console.log("[AUTH] Verification email sent");
    } else {
      console.warn("[AUTH] Verification email was not sent");
    }

    // Do NOT auto-login — user must verify email first
    res.status(201).json({
      success: true,
      requiresVerification: true,
      emailSent,
      message: emailSent
        ? "Account created! Check your email for a verification link."
        : "Account created, but email delivery could not be confirmed. Check your inbox and spam folder before requesting another link.",
      user: {
        id: String(newUser.id),
        email: newUser.email,
        role: newUser.role || "user",
        accountType,
      },
    });
  }),
);

/**
 * POST /auth/login
 * Login with email + password. Validates against DB with bcrypt.
 */
router.post(
  "/login",
  loginLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ success: false, message: parsed.error.errors[0].message });
      return;
    }

    const { email, password, rememberMe } = parsed.data;

    const result = await db.execute(
      sql`SELECT id, username, email, password, role, is_verified, display_name,
                 failed_login_attempts, locked_until, must_change_password,
                 subscription_tier, subscription_status, trial_tier, trial_started_at, trial_expires_at,
                 oauth_provider
          FROM users WHERE LOWER(email) = LOWER(${email}) ORDER BY id`,
    );

    const rows = (result.rows || []) as any[];
    const requestedAccountId = req.body?.accountId
      ? Number(req.body.accountId)
      : null;
    const selectedUser = requestedAccountId
      ? rows.find((row) => Number(row.id) === Number(requestedAccountId)) ||
        null
      : rows[0] || null;

    if (rows.length > 1 && !requestedAccountId) {
      const accounts = rows.map((row) => ({
        id: Number(row.id),
        email: row.email,
        username: row.username,
        role: row.role || "user",
        name: row.display_name || row.username || null,
      }));

      res.json({
        success: true,
        requiresAccountSelection: true,
        accounts,
        message:
          "Multiple accounts were found for this email. Please choose one.",
      });
      return;
    }

    const user = selectedUser;

    // Account lockout check
    if (user?.lockedUntil && new Date(user.lockedUntil) > new Date()) {
      const unlockMins = Math.ceil(
        (new Date(user.lockedUntil).getTime() - Date.now()) / 60000,
      );
      res.status(423).json({
        success: false,
        message: `Account temporarily locked. Try again in ${unlockMins} minute(s).`,
      });
      return;
    }

    // Generic invalid-credential message to prevent user enumeration
    if (!user) {
      res
        .status(401)
        .json({ success: false, message: "Invalid email or password" });
      return;
    }

    // Detect OAuth-only users (they have random hex passwords, not user-set)
    if (user?.oauth_provider && !isSuperadmin(user.email)) {
      const provider = user.oauth_provider;
      res.status(400).json({
        success: false,
        message: `This account uses ${provider} sign-in. Please sign in with ${provider} instead.`,
        oauthProvider: provider,
      });
      return;
    }

    const passwordValid = await bcrypt.compare(password, user.password);

    if (!passwordValid) {
      const failedAttempts = (user.failedLoginAttempts || 0) + 1;
      const shouldLock = failedAttempts >= MAX_FAILED_ATTEMPTS;

      await db
        .update(schema.users)
        .set({
          failedLoginAttempts: failedAttempts,
          lockedUntil: shouldLock
            ? new Date(Date.now() + LOCK_DURATION_MS)
            : null,
        })
        .where(eq(schema.users.id, user.id));

      res
        .status(401)
        .json({ success: false, message: "Invalid email or password" });
      return;
    }

    // Check email verification — all unverified users blocked (superadmin auto-bypasses)
    if (!user.is_verified && !isSuperadmin(email)) {
      res.status(403).json({
        success: false,
        requiresVerification: true,
        message:
          "Please verify your email before logging in. Check your inbox for the verification link.",
        email: user.email,
      });
      return;
    }

    // Successful login — reset failure counters
    await db
      .update(schema.users)
      .set({ failedLoginAttempts: 0, lockedUntil: null })
      .where(eq(schema.users.id, user.id));

    // TSR whitelist check: if user is whitelisted + high-tier, upgrade role
    let effectiveLoginRole = user.role || "user";
    const userTier = (user.subscription_tier || "free").toLowerCase();
    if (
      effectiveLoginRole === "user" &&
      ["max", "enterprise"].includes(userTier) &&
      (await isTsrWhitelisted(user.email))
    ) {
      effectiveLoginRole = "tsr";
      // Persist role upgrade on first match
      if (user.role !== "tsr") {
        await db
          .update(schema.users)
          .set({ role: "tsr" })
          .where(eq(schema.users.id, user.id));
      }
    }

    // Require a second factor before issuing any privileged staff session.
    if (OTP_REQUIRED_ROLES.includes(effectiveLoginRole)) {
      const ownerTotpRequired =
        effectiveLoginRole === "superuser" && isSuperadmin(user.email);
      if (ownerTotpRequired && !isValidTotpSecret(process.env.SUPERADMIN_TOTP_SECRET)) {
        console.error(
          "[AUTH] Owner sign-in blocked: SUPERADMIN_TOTP_SECRET is not configured with a valid Base32 secret",
        );
        res.status(503).json({
          success: false,
          message:
            "Owner authenticator is not configured. Contact the deployment administrator.",
        });
        return;
      }

      if (!ownerTotpRequired) {
        const code = generateOtpCode();
        const codeHash = await bcrypt.hash(code, 10);
        await db.execute(
          sql`DELETE FROM verification_tokens WHERE user_id = ${user.id} AND type = 'login_otp'`,
        );
        await db.insert(schema.verificationTokens).values({
          userId: user.id,
          token: codeHash,
          type: "login_otp",
          expiresAt: new Date(Date.now() + OTP_EXPIRY_MS),
        });

        const emailSent = await sendEmail(
          user.email,
          "Your Verso Air sign-in code",
          `<p>Your verification code is:</p><h2 style="letter-spacing:4px">${code}</h2><p>This code expires in 10 minutes. If you didn't try to sign in, ignore this email.</p>`,
        );
        if (!emailSent) {
          await db.execute(
            sql`DELETE FROM verification_tokens WHERE user_id = ${user.id} AND type = 'login_otp'`,
          );
          res.status(503).json({
            success: false,
            message:
              "Unable to send the sign-in verification code. Please try again later.",
          });
          return;
        }
      }

      const otpToken = jwt.sign(
        {
          userId: String(user.id),
          purpose: "login_otp",
          factor: ownerTotpRequired ? "totp" : "email",
          rememberMe,
        },
        getJwtSecret(),
        { expiresIn: "10m" },
      );

      res.json({
        success: true,
        requiresOtp: true,
        otpToken,
        otpMethod: ownerTotpRequired ? "authenticator" : "email",
        email: user.email,
      });
      return;
    }

    await finishLogin(user, effectiveLoginRole, req, res, rememberMe);
  }),
);

/**
 * POST /auth/verify-login-otp
 * Completes privileged login after the required second factor is verified.
 */
router.post(
  "/verify-login-otp",
  loginLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const { otpToken, code } = req.body || {};
    if (!otpToken || !code) {
      res
        .status(400)
        .json({ success: false, message: "Missing code or token" });
      return;
    }

    let payload: any;
    try {
      payload = jwt.verify(otpToken, getJwtSecret());
    } catch {
      res.status(401).json({
        success: false,
        message: "Verification session expired. Please sign in again.",
      });
      return;
    }
    if (payload.purpose !== "login_otp" || !payload.userId) {
      res.status(401).json({ success: false, message: "Invalid token" });
      return;
    }

    const userId = parseInt(payload.userId, 10);
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      res.status(401).json({ success: false, message: "Invalid token" });
      return;
    }

    if (payload.factor === "totp") {
      const result = await db.execute(
        sql`SELECT id, username, email, role, is_verified, display_name, must_change_password,
                   subscription_tier, subscription_status, trial_tier, trial_started_at, trial_expires_at
            FROM users WHERE id = ${userId} LIMIT 1`,
      );
      const user = result.rows?.[0] as any;
      const secret = process.env.SUPERADMIN_TOTP_SECRET;
      if (
        !user ||
        user.role !== "superuser" ||
        !isSuperadmin(user.email) ||
        !isValidTotpSecret(secret)
      ) {
        res.status(401).json({
          success: false,
          message: "Authenticator verification is unavailable. Sign in again.",
        });
        return;
      }

      const acceptedStep = verifyTotpCode(secret, String(code), Date.now());
      if (acceptedStep === null) {
        res.status(401).json({ success: false, message: "Incorrect or expired code" });
        return;
      }

      const now = new Date();
      await db.execute(
        sql`DELETE FROM verification_tokens
            WHERE user_id = ${userId} AND type = 'login_totp' AND expires_at < ${now}`,
      );
      const consumedStep = await db.execute(
        sql`INSERT INTO verification_tokens (user_id, token, type, expires_at)
            VALUES (${userId}, ${`totp:${userId}:${acceptedStep}`}, 'login_totp', ${new Date(now.getTime() + 120_000)})
            ON CONFLICT (token) DO NOTHING
            RETURNING id`,
      );
      if (!consumedStep.rows?.length) {
        res.status(401).json({
          success: false,
          message: "That authenticator code was already used. Wait for a new code.",
        });
        return;
      }

      await finishLogin(
        user,
        user.role,
        req,
        res,
        payload.rememberMe === true,
        true,
        payload.geoAdminCodeAuthenticated === true,
      );
      return;
    }

    if (payload.factor !== "email") {
      res.status(401).json({ success: false, message: "Invalid token" });
      return;
    }

    const tokenRows = await db.execute(
      sql`SELECT id, token, expires_at FROM verification_tokens
          WHERE user_id = ${userId} AND type = 'login_otp'
          ORDER BY id DESC LIMIT 1`,
    );
    const tokenRecord = tokenRows.rows?.[0] as any;

    if (!tokenRecord || new Date(tokenRecord.expires_at) < new Date()) {
      res.status(401).json({
        success: false,
        message: "Code expired. Please sign in again to get a new one.",
      });
      return;
    }

    const codeValid = await bcrypt.compare(String(code), tokenRecord.token);
    if (!codeValid) {
      res.status(401).json({ success: false, message: "Incorrect code" });
      return;
    }

    // One-time use — delete immediately
    await db.execute(
      sql`DELETE FROM verification_tokens WHERE id = ${tokenRecord.id}`,
    );

    const result = await db.execute(
      sql`SELECT id, username, email, role, is_verified, display_name, must_change_password,
                 subscription_tier, subscription_status, trial_tier, trial_started_at, trial_expires_at
          FROM users WHERE id = ${userId} LIMIT 1`,
    );
    const user = result.rows?.[0] as any;
    if (!user) {
      res.status(404).json({ success: false, message: "User not found" });
      return;
    }
    if (user.role === "superuser" && isSuperadmin(user.email)) {
      res.status(401).json({
        success: false,
        message: "Owner accounts must verify with their authenticator app.",
      });
      return;
    }

    await finishLogin(
      user,
      user.role || "user",
      req,
      res,
      payload.rememberMe === true,
    );
  }),
);

/**
 * POST /auth/logout
 * Clears the auth cookie server-side and revokes the current session
 */
router.post(
  "/logout",
  asyncHandler(async (req: Request, res: Response) => {
    const token = getTokenFromRequest(req);
    const revocationError = await revokeSessionForLogout(token, (sessionToken) =>
      revokeSessionByHash(hashToken(sessionToken), "logout"),
    );
    clearAdminElevation(res);
    res.clearCookie("auth_token", { path: "/" });
    if (revocationError) {
      console.error(
        "[SESSION] Failed to revoke session on logout:",
        revocationError,
      );
      return res.status(503).json({
        success: false,
        message: "Could not revoke the server session. Please retry logout.",
      });
    }
    res.json({ success: true });
  }),
);

/**
 * GET /auth/verify-email
 * Verifies user's email via token from the verification email link.
 * Marks user as verified, deletes token, redirects to login page.
 */
router.get(
  "/verify-email",
  asyncHandler(async (req: Request, res: Response) => {
    const { token } = req.query;

    if (!token || typeof token !== "string") {
      // Redirect to signin with error
      const appUrl = (
        process.env.APP_PUBLIC_URL ||
        process.env.RENDER_EXTERNAL_URL ||
        process.env.VERSOAIR_URL ||
        ""
      ).replace(/\/$/, "");
      res.redirect(`${appUrl}/signin?verification=invalid`);
      return;
    }

    // Find token in database
    const result = await db.execute(
      sql`SELECT vt.id, vt.user_id, vt.expires_at, u.email, u.is_verified 
          FROM verification_tokens vt 
          JOIN users u ON u.id = vt.user_id 
          WHERE vt.token = ${token} AND vt.type = 'email_verification' 
          LIMIT 1`,
    );

    const tokenRecord = result.rows?.[0] as any;

    if (!tokenRecord) {
      const appUrl = (
        process.env.APP_PUBLIC_URL ||
        process.env.RENDER_EXTERNAL_URL ||
        process.env.VERSOAIR_URL ||
        ""
      ).replace(/\/$/, "");
      res.redirect(`${appUrl}/signin?verification=invalid`);
      return;
    }

    // Check if already verified
    if (tokenRecord.is_verified) {
      // Delete the token and redirect to login
      await db.execute(
        sql`DELETE FROM verification_tokens WHERE id = ${tokenRecord.id}`,
      );
      const appUrl = (
        process.env.APP_PUBLIC_URL ||
        process.env.RENDER_EXTERNAL_URL ||
        process.env.VERSOAIR_URL ||
        ""
      ).replace(/\/$/, "");
      res.redirect(`${appUrl}/signin?verification=already`);
      return;
    }

    // Check token expiry
    if (new Date(tokenRecord.expires_at) < new Date()) {
      await db.execute(
        sql`DELETE FROM verification_tokens WHERE id = ${tokenRecord.id}`,
      );
      const appUrl = (
        process.env.APP_PUBLIC_URL ||
        process.env.RENDER_EXTERNAL_URL ||
        process.env.VERSOAIR_URL ||
        ""
      ).replace(/\/$/, "");
      res.redirect(`${appUrl}/signin?verification=expired`);
      return;
    }

    // Mark user as verified
    await db
      .update(schema.users)
      .set({ isVerified: true, verifiedAt: new Date() })
      .where(eq(schema.users.id, tokenRecord.user_id));

    // Delete used token
    await db.execute(
      sql`DELETE FROM verification_tokens WHERE user_id = ${tokenRecord.user_id} AND type = 'email_verification'`,
    );

    console.log(`[AUTH] Email verified for user ${tokenRecord.email}`);

    // --- Auto-login the newly verified user ---
    // Fetch full user record for JWT payload
    const verifiedUserResult = await db.execute(
      sql`SELECT id, email, role, subscription_tier, display_name, username FROM users WHERE id = ${tokenRecord.user_id} LIMIT 1`,
    );
    const verifiedUser = verifiedUserResult.rows?.[0] as any;

    const appUrl = (
      process.env.APP_PUBLIC_URL ||
      process.env.RENDER_EXTERNAL_URL ||
      process.env.VERSOAIR_URL ||
      ""
    ).replace(/\/$/, "");

    if (verifiedUser) {
      if (verifiedUser.role === "superuser") {
        res.redirect(
          `${appUrl}/auth/signin?redirect=%2Fgeo-admin&error=owner_password_totp_required`,
        );
        return;
      }

      const verifyToken = jwt.sign(
        {
          userId: String(verifiedUser.id),
          email: verifiedUser.email,
          role: verifiedUser.role || "user",
          subscriptionTier: verifiedUser.subscription_tier || "free",
        },
        getJwtSecret(),
        { expiresIn: JWT_EXPIRES_IN },
      );
      setAuthCookie(res, verifyToken);
      await createSession(verifiedUser.id, verifyToken, req, {
        revokeOthers: true,
      });

      const displayName =
        verifiedUser.display_name || verifiedUser.username || "";
      const needsName = isPlaceholderName(verifiedUser.display_name, verifiedUser.username);
      const userName = encodeURIComponent(
        displayName || verifiedUser.email.split("@")[0],
      );
      res.redirect(
        `${appUrl}/signin?verification=success&autologin=1&name=${userName}&needsName=${needsName ? "1" : "0"}&role=${verifiedUser.role || "user"}`,
      );
    } else {
      // Fallback: no user found (shouldn't happen) — redirect to signin
      res.redirect(`${appUrl}/signin?verification=success`);
    }
  }),
);

/**
 * POST /auth/resend-verification
 * Resends the verification email for unverified accounts
 */
router.post(
  "/resend-verification",
  forgotPasswordLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const { email } = req.body;

    if (!email || typeof email !== "string") {
      res.status(400).json({ success: false, message: "Email is required" });
      return;
    }

    // Find user
    const result = await db.execute(
      sql`SELECT id, email, is_verified FROM users WHERE LOWER(email) = LOWER(${email}) LIMIT 1`,
    );
    const user = result.rows?.[0] as any;

    if (!user) {
      // Generic message to prevent user enumeration
      res.json({
        success: true,
        message:
          "If that email is registered, a verification link has been sent.",
        emailSent: null,
      });
      return;
    }

    if (user.is_verified) {
      res.json({
        success: true,
        message: "This email is already verified. You can log in.",
        emailSent: false,
      });
      return;
    }

    // Delete old verification tokens for this user
    await db.execute(
      sql`DELETE FROM verification_tokens WHERE user_id = ${user.id} AND type = 'email_verification'`,
    );

    // Generate new token
    const verificationToken = crypto.randomBytes(32).toString("hex");
    const tokenExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

    await db.insert(schema.verificationTokens).values({
      userId: user.id,
      token: verificationToken,
      type: "email_verification",
      expiresAt: tokenExpiry,
    });

    // Send verification email
    const sent = await sendVerificationEmail(user.email, verificationToken);

    if (sent) {
      console.log("[AUTH] Verification email resent");
    } else {
      console.warn("[AUTH] Failed to resend verification email");
    }

    res.json({
      success: true,
      emailSent: sent,
      message: sent
        ? "Verification email sent. Check your inbox and spam folder."
        : "We couldn't confirm email delivery. Check your inbox and spam folder before retrying.",
    });
  }),
);

/**
 * GET /auth/verify
 * Verify token validity (checks cookie or Authorization header)
 */
router.get(
  "/verify",
  asyncHandler(async (req: Request, res: Response) => {
    const token = getTokenFromRequest(req);
    if (!token) {
      res.status(401).json({ success: false, message: "No token provided" });
      return;
    }

    try {
      const decoded = jwt.verify(token, getJwtSecret());
      res.json({ success: true, user: decoded });
    } catch {
      res
        .status(401)
        .json({ success: false, message: "Invalid or expired token" });
    }
  }),
);

/**
 * GET /auth/session
 * Return current user info from token (JWT only — base64 geo-admin tokens removed).
 * Signed-out visitors without credentials receive 200 { authenticated: false, user: null }
 * so initial page hydration does not spam browser console 401 errors, while any request
 * carrying a token still runs through requireAuth() (JWT, revocation, verification, MFA).
 */
router.get(
  "/session",
  (req: Request, res: Response, next: NextFunction) => {
    res.set("Cache-Control", "no-store");
    if (!getTokenFromRequest(req)) {
      res.json({ success: true, authenticated: false, user: null });
      return;
    }
    next();
  },
  requireAuth(),
  asyncHandler(async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");

    const token = getTokenFromRequest(req);
    if (!token) {
      res.json({ success: true, authenticated: false, user: null });
      return;
    }

    try {
      // Try to verify as JWT
      const decoded: any = jwt.verify(token, getJwtSecret());
      const userId = decoded.userId || decoded.sub;

      // Query DB for up-to-date subscription fields
      const dbResult = await db.execute(
        sql`SELECT id, username, email, role, account_type, business_name,
                   subscription_tier, subscription_status,
                   trial_tier, trial_started_at, trial_expires_at,
                   display_name, created_at
            FROM users WHERE id = ${Number(userId)} LIMIT 1`,
      );
      const dbUser = dbResult.rows?.[0] as any;
      if (!dbUser) {
        res.status(401).json({ success: false, user: null, message: "Account not found" });
        return;
      }

      const isAdmin =
        (dbUser?.role || decoded.role) === "admin" ||
        (dbUser?.role || decoded.role) === "superuser" ||
        (dbUser?.role || decoded.role) === "moderator";

      // Fetch capabilities for portal access detection
      let capabilities: any = null;
      try {
        capabilities = await computeUserCapabilities(Number(userId));
      } catch (e) {
        console.warn("[AUTH] Could not compute capabilities:", e);
      }

      // Fetch personal avatar/cover/bio from social_users (fail-soft if absent)
      let socialIdentity: {
        avatar_url?: string | null;
        cover_image_url?: string | null;
        headline?: string | null;
        bio?: string | null;
      } | null = null;
      try {
        const socialRes = await db.execute(
          sql`SELECT avatar_url, cover_image_url, headline, bio
              FROM social_users WHERE user_id = ${Number(userId)} LIMIT 1`,
        );
        socialIdentity = (socialRes.rows?.[0] as any) || null;
      } catch {
        // Pre-migration or absent social_users row — safe to omit
      }

      // Determine if this is a first-time login (account created within last 5 minutes of first session check)
      const createdAt = dbUser?.created_at ? new Date(dbUser.created_at) : null;
      const isNewAccount = createdAt
        ? Date.now() - createdAt.getTime() < 5 * 60 * 1000
        : false;
      const userDisplayName = dbUser?.display_name || null;
      const effectiveRole = normalizeAccountRoleFromEmail(
        dbUser?.email || decoded.email,
        dbUser?.role || decoded.role || "user",
      );

      res.json({
        success: true,
        user: {
          id: userId,
          email: dbUser?.email || decoded.email || "",
          username: dbUser?.username || null,
          displayName: userDisplayName,
          name:
            userDisplayName ||
            dbUser?.username ||
            decoded.name ||
            decoded.email?.split("@")[0] ||
            "User",
          isAdmin,
          role: effectiveRole,
          accountType: dbUser?.account_type || "general",
          businessName: dbUser?.business_name || null,
          isFirstLogin: isNewAccount && !userDisplayName,
          needsDisplayName: isPlaceholderName(userDisplayName, dbUser?.username),
          subscriptionTier: dbUser?.subscription_tier || "free",
          subscriptionStatus: dbUser?.subscription_status || "active",
          trialTier: dbUser?.trial_tier || null,
          trialStartedAt: dbUser?.trial_started_at || null,
          trialExpiresAt: dbUser?.trial_expires_at || null,
          // True only for sessions opened with the personal GeoAdmin access code;
          // the Admin Panel refuses any other session, so the client needs to know.
          geoAdminCodeAuthenticated: decoded.geoAdminCodeAuthenticated === true,
          // Portal capabilities
          portals: capabilities?.portals || ["general"],
          hasArtistProfile: capabilities?.hasArtistProfile || false,
          isContractor: capabilities?.isContractor || false,
          hasOAuthAccount: capabilities?.hasOAuthAccount || false,
          canAccessBlog: capabilities?.canAccessBlog || false,
          avatar: socialIdentity?.avatar_url || null,
          avatarUrl: socialIdentity?.avatar_url || null,
          coverImageUrl: socialIdentity?.cover_image_url || null,
          headline: socialIdentity?.headline || null,
          bio: socialIdentity?.bio || null,
        },
      });
    } catch {
      res
        .status(401)
        .json({ success: false, user: null, message: "Not authenticated" });
    }
  }),
);

/**
 * POST /auth/forgot-password
 * Generate a time-limited password reset token and (in production) send email
 */
router.post(
  "/forgot-password",
  forgotPasswordLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = forgotPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ success: false, message: parsed.error.errors[0].message });
      return;
    }

    // Always respond 200 to prevent email enumeration
    const GENERIC_OK = {
      success: true,
      message: "If that email is registered, a reset link has been sent.",
    };

    const [user] = await db
      .select({ id: schema.users.id, email: schema.users.email })
      .from(schema.users)
      .where(eq(schema.users.email, parsed.data.email.toLowerCase()))
      .limit(1);

    if (!user) {
      res.json(GENERIC_OK);
      return;
    }

    // Sign a short-lived reset token containing the user id
    const resetToken = jwt.sign(
      { userId: String(user.id), purpose: "password_reset" },
      getJwtSecret(),
      { expiresIn: "1h" } as any,
    );

    // Store hashed reset token in DB
    const hashedResetToken = await bcrypt.hash(resetToken, 8);
    await db
      .update(schema.users)
      .set({
        passwordResetToken: hashedResetToken,
        passwordResetExpires: new Date(Date.now() + RESET_TOKEN_EXPIRY_MS),
      })
      .where(eq(schema.users.id, user.id));

    // Keep responses enumeration-safe and invalidate reset tokens when delivery fails.
    const sent = await sendPasswordResetEmail(user.email, resetToken);
    if (!sent) {
      await db
        .update(schema.users)
        .set({
          passwordResetToken: null,
          passwordResetExpires: null,
        })
        .where(eq(schema.users.id, user.id));
      console.warn(
        "[AUTH] Password reset email delivery failed; undelivered reset token cleared.",
      );
    }

    res.json(GENERIC_OK);
  }),
);

/** POST /auth/admin-gate — passwordless, account-specific GeoAdmin code login. */
router.post(
  "/admin-gate",
  loginLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const { staffCode } = req.body ?? {};
    if (
      typeof staffCode !== "string" ||
      !STAFF_CODE_SHAPE.test(normalizeCode(staffCode))
    ) {
      return res.status(400).json({
        success: false,
        message: "Enter your GeoAdmin access code.",
      });
    }
    const normalizedCode = normalizeCode(staffCode);
    const throttleKey = codeKey(req, normalizedCode);
    if (codeBlocked(throttleKey, normalizedCode)) {
      return res.status(429).json({
        success: false,
        message: "Too many attempts. Try again later.",
      });
    }

    const configuredIdentity = matchGeoAdminStaffCode(normalizedCode);
    const [codeUser] = await db
      .select({
        id: schema.users.id,
        email: schema.users.email,
        username: schema.users.username,
        gateUsername: schema.users.gateUsername,
        role: schema.users.role,
        subscriptionTier: schema.users.subscriptionTier,
        isVerified: schema.users.isVerified,
        failedLoginAttempts: schema.users.failedLoginAttempts,
        lockedUntil: schema.users.lockedUntil,
        mustChangePassword: schema.users.mustChangePassword,
      })
      .from(schema.users)
      .where(
        and(
          eq(
            schema.users.geoAdminCodeHash,
            hashGeoAdminAccessCode(normalizedCode),
          ),
          inArray(schema.users.role, ["admin", "moderator", "tsr"]),
        ),
      )
      .limit(1);
    if (configuredIdentity && codeUser) {
      console.error("[AUTH] GeoAdmin code is configured for multiple identities");
      return res.status(503).json({
        success: false,
        message: "GeoAdmin access-code configuration conflict.",
      });
    }
    if (!configuredIdentity && !codeUser) {
      codeFailed(throttleKey, normalizedCode);
      return res.status(403).json({
        success: false,
        message: "Invalid credentials.",
      });
    }
    const staffIdentity =
      codeUser?.gateUsername || codeUser?.username || configuredIdentity;

    const userQuery = db
      .select({
        id: schema.users.id,
        email: schema.users.email,
        role: schema.users.role,
        subscriptionTier: schema.users.subscriptionTier,
        isVerified: schema.users.isVerified,
        failedLoginAttempts: schema.users.failedLoginAttempts,
        lockedUntil: schema.users.lockedUntil,
        mustChangePassword: schema.users.mustChangePassword,
      })
      .from(schema.users);
    const ownerEmail = process.env.SUPERADMIN_EMAIL?.trim().toLowerCase();
    if (staffIdentity === "superadmin" && !ownerEmail) {
      console.error(
        "[AUTH] SuperAdmin GeoAdmin code login blocked: SUPERADMIN_EMAIL is not configured",
      );
      return res.status(503).json({
        success: false,
        message: "Owner GeoAdmin sign-in is not configured.",
      });
    }
    const identityCondition =
      configuredIdentity === "superadmin"
        ? and(
            eq(schema.users.email, ownerEmail ?? ""),
            eq(schema.users.role, "superuser"),
          )
        : and(
            or(
              eq(schema.users.username, staffIdentity ?? ""),
              eq(schema.users.gateUsername, staffIdentity ?? ""),
            ),
            inArray(schema.users.role, ["admin", "moderator", "tsr"]),
          );
    const [user] = codeUser
      ? [codeUser]
      : await userQuery.where(identityCondition).limit(1);

    if (!user) {
      codeFailed(throttleKey, normalizedCode);
      return res.status(403).json({
        success: false,
        message: "Invalid credentials.",
      });
    }

    const lockout = getAdminGateLockout(user);
    if (lockout) {
      return res.status(lockout.status).json({
        success: false,
        message: lockout.message,
        error: { code: lockout.code, message: lockout.message },
      });
    }

    const ownerCodeLogin = configuredIdentity === "superadmin";
    if (!user.isVerified && !ownerCodeLogin) {
      return res.status(403).json({
        success: false,
        message: "This GeoAdmin account must be verified before code sign-in.",
      });
    }

    if (ownerCodeLogin) {
      if (!isValidTotpSecret(process.env.SUPERADMIN_TOTP_SECRET)) {
        console.error(
          "[AUTH] Owner GeoAdmin code login blocked: SUPERADMIN_TOTP_SECRET is not configured with a valid Base32 secret",
        );
        return res.status(503).json({
          success: false,
          message:
            "Owner authenticator is not configured. Contact the deployment administrator.",
        });
      }
      const otpToken = jwt.sign(
        {
          userId: String(user.id),
          purpose: "login_otp",
          factor: "totp",
          rememberMe: false,
          geoAdminCodeAuthenticated: true,
        },
        getJwtSecret(),
        { expiresIn: "10m" },
      );
      return res.json({
        success: true,
        requiresOtp: true,
        otpToken,
        otpMethod: "authenticator",
        email: user.email,
      });
    }

    await db
      .update(schema.users)
      .set({ failedLoginAttempts: 0, lockedUntil: null })
      .where(eq(schema.users.id, user.id));

    const role = user.role!;
    const token = jwt.sign(
      {
        userId: String(user.id),
        email: user.email,
        role,
        subscriptionTier: user.subscriptionTier || "free",
        geoAdminCodeAuthenticated: true,
      },
      getJwtSecret(),
      { expiresIn: JWT_EXPIRES_IN },
    );

    setAuthCookie(res, token);
    await createSession(user.id, token, req, { revokeOthers: true });
    issueAdminElevation(res, String(user.id));

    // Compute capabilities for portal access
    let capabilities: any = null;
    try {
      capabilities = await computeUserCapabilities(user.id);
    } catch (e) {
      console.warn("[AUTH] Could not compute capabilities on admin-gate:", e);
    }

    res.json({
      success: true,
      token,
      user: {
        id: String(user.id),
        email: user.email,
        username: staffIdentity,
        role,
        portals: capabilities?.portals || ["general"],
      },
    });
  }),
);

/** GET /auth/admin-elevation — does the server still consider this admin session unlocked? */
router.get("/admin-elevation", requireAuth(), (req: Request, res: Response) => {
  res.json({ elevated: hasAdminElevation(req) });
});

/**
 * POST /auth/geo-admin
 * ⛔ DISABLED — This endpoint previously issued admin JWTs with a weak 7-char password.
 * All admin access now requires proper authentication via /auth/login.
 * Only superuser accounts have unrestricted access.
 */
router.post(
  "/geo-admin",
  asyncHandler(async (req: Request, res: Response) => {
    res.status(403).json({
      success: false,
      message:
        "Geo-admin gate is disabled. Use standard login with proper credentials.",
    });
  }),
);

/** Retired: GeoAdmin staff accounts can only be created through invitations. */
router.post(
  "/register-geoadmin",
  (_req: Request, res: Response) => {
    const message =
      "GeoAdmin self-registration has been retired. A superuser must send an invitation from Geo Admin access management.";
    res.status(410).json({
      success: false,
      message,
      error: { code: "ENDPOINT_RETIRED", message },
      replacement: "/auth/geoadmin-access",
    });
  },
);

/**
 * POST /auth/reset-password
 * Validate reset token and set new hashed password
 */
router.post(
  "/reset-password",
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = resetPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ success: false, message: parsed.error.errors[0].message });
      return;
    }

    const { token, password } = parsed.data;

    let decoded: any;
    try {
      decoded = jwt.verify(token, getJwtSecret());
    } catch {
      res.status(400).json({
        success: false,
        message: "Reset link is invalid or has expired.",
      });
      return;
    }

    if (decoded.purpose !== "password_reset") {
      res.status(400).json({ success: false, message: "Invalid reset token." });
      return;
    }

    const [user] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, Number(decoded.userId)))
      .limit(1);

    if (!user || !user.passwordResetToken || !user.passwordResetExpires) {
      res.status(400).json({
        success: false,
        message: "Reset link is invalid or has expired.",
      });
      return;
    }

    if (new Date(user.passwordResetExpires) < new Date()) {
      res.status(400).json({
        success: false,
        message: "Reset link has expired. Request a new one.",
      });
      return;
    }

    const tokenValid = await bcrypt.compare(token, user.passwordResetToken);
    if (!tokenValid) {
      res.status(400).json({
        success: false,
        message: "Reset link is invalid or has expired.",
      });
      return;
    }

    const passwordMatchesCurrent = await bcrypt.compare(password, user.password);
    if (passwordMatchesCurrent) {
      res.status(400).json({
        success: false,
        message: "Choose a password different from your current password.",
      });
      return;
    }

    const passwordIdentity = password.toLocaleLowerCase().replace(/[^a-z0-9]/g, "");
    const identityTerms = [
      user.email.split("@")[0],
      user.username,
      user.displayName ?? "",
    ]
      .flatMap((value) => value.toLocaleLowerCase().split(/[^a-z0-9]+/))
      .filter((term) => term.length >= 3);

    if (
      identityTerms.some((term) =>
        passwordIdentity.includes(term.replace(/[^a-z0-9]/g, "")),
      )
    ) {
      res.status(400).json({
        success: false,
        message: "Don't include your email address or account name in your password.",
      });
      return;
    }

    const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);

    await db
      .update(schema.users)
      .set({
        password: hashedPassword,
        passwordResetToken: null,
        passwordResetExpires: null,
        failedLoginAttempts: 0,
        lockedUntil: null,
      })
      .where(eq(schema.users.id, user.id));

    clearAdminElevation(res);
    res.clearCookie("auth_token", { path: "/" });
    res.json({
      success: true,
      message: "Password has been reset. Please sign in.",
    });
  }),
);

/**
 * POST /auth/start-trial
 * Start a 7-day free trial for the authenticated user.
 * Body: { tier: "essential" | "verified" | "max" | "enterprise" }
 * Only one trial is allowed — re-trials are blocked.
 */
const startTrialSchema = z.object({
  tier: z.enum(["essential", "verified", "max", "enterprise"]),
});

router.post(
  "/start-trial",
  asyncHandler(async (req: Request, res: Response) => {
    if (!freeTrialsEnabled() || !commercialSubscriptionsEnabled()) {
      rejectUnavailableTrial(res);
      return;
    }

    const token = getTokenFromRequest(req);
    if (!token) {
      res
        .status(401)
        .json({ success: false, message: "Authentication required" });
      return;
    }

    let decoded: any;
    try {
      decoded = jwt.verify(token, getJwtSecret());
    } catch {
      res
        .status(401)
        .json({ success: false, message: "Invalid or expired token" });
      return;
    }

    const userId = Number(decoded.userId);
    if (!userId || isNaN(userId)) {
      res.status(400).json({ success: false, message: "Invalid user session" });
      return;
    }

    const parsed = startTrialSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Valid tier required (essential, verified, max, enterprise)",
      });
      return;
    }

    // Check if user already used a trial
    const userResult = await db.execute(
      sql`SELECT id, trial_tier, trial_started_at, subscription_tier FROM users WHERE id = ${userId} LIMIT 1`,
    );
    const user = userResult.rows?.[0] as any;

    if (!user) {
      res.status(404).json({ success: false, message: "User not found" });
      return;
    }

    if (user.trial_started_at) {
      res.status(409).json({
        success: false,
        message: "You have already used your free trial. Upgrade to continue.",
      });
      return;
    }

    // Activate 7-day trial
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

    await db
      .update(schema.users)
      .set({
        trialTier: parsed.data.tier,
        trialStartedAt: now,
        trialExpiresAt: expiresAt,
      })
      .where(eq(schema.users.id, userId));

    console.log(
      `[AUTH] Trial started: user ${userId} → tier ${parsed.data.tier} until ${expiresAt.toISOString()}`,
    );

    res.json({
      success: true,
      trial: {
        tier: parsed.data.tier,
        startedAt: now.toISOString(),
        expiresAt: expiresAt.toISOString(),
      },
    });
  }),
);

// ═══════════════════════════════════════════════════════════════════════════════
// � USER ACCOUNT — self-service profile, password, and preferences
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * GET /auth/account/profile
 * Get current user's profile information
 */
router.get(
  "/account/profile",
  asyncHandler(async (req: Request, res: Response) => {
    const userId = (req as any).user?.userId;
    if (!userId) {
      res.status(401).json({ success: false, message: "Not authenticated" });
      return;
    }
    const [user] = await db
      .select({
        id: schema.users.id,
        username: schema.users.username,
        email: schema.users.email,
        role: schema.users.role,
        isVerified: schema.users.isVerified,
        subscriptionTier: schema.users.subscriptionTier,
        subscriptionStatus: schema.users.subscriptionStatus,
        oauthProvider: schema.users.oauthProvider,
        createdAt: schema.users.createdAt,
      })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
      .limit(1);
    if (!user) {
      res.status(404).json({ success: false, message: "User not found" });
      return;
    }
    res.json({ success: true, profile: user });
  }),
);

/**
 * PUT /auth/account/profile
 * Update current user's display name (username)
 */
router.put(
  "/account/profile",
  asyncHandler(async (req: Request, res: Response) => {
    const userId = (req as any).user?.userId;
    if (!userId) {
      res.status(401).json({ success: false, message: "Not authenticated" });
      return;
    }
    const { username } = req.body;
    if (
      !username ||
      typeof username !== "string" ||
      username.trim().length < 2
    ) {
      res.status(400).json({
        success: false,
        message: "Username must be at least 2 characters",
      });
      return;
    }
    // Check uniqueness
    const existing = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(
        and(eq(schema.users.username, username.trim()), sql`id != ${userId}`),
      )
      .limit(1);
    if (existing.length > 0) {
      res
        .status(409)
        .json({ success: false, message: "Username already taken" });
      return;
    }
    await db
      .update(schema.users)
      .set({ username: username.trim() })
      .where(eq(schema.users.id, userId));
    res.json({ success: true, message: "Profile updated" });
  }),
);

/**
 * POST /auth/account/set-display-name
 * Set or update the user's display name.
 * First-time set (displayName is null) — no password required.
 * Subsequent changes — requires current password for security.
 */
router.post(
  "/account/set-display-name",
  asyncHandler(async (req: Request, res: Response) => {
    const userId = (req as any).user?.userId;
    if (!userId) {
      res.status(401).json({ success: false, message: "Not authenticated" });
      return;
    }

    const { displayName, currentPassword } = req.body;

    if (
      !displayName ||
      typeof displayName !== "string" ||
      displayName.trim().length < 2
    ) {
      res.status(400).json({
        success: false,
        message: "Display name must be at least 2 characters",
      });
      return;
    }

    if (displayName.trim().length > 50) {
      res.status(400).json({
        success: false,
        message: "Display name cannot exceed 50 characters",
      });
      return;
    }

    // Fetch current user
    const [user] = await db
      .select({
        displayName: schema.users.displayName,
        username: schema.users.username,
        password: schema.users.password,
      })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
      .limit(1);

    if (!user) {
      res.status(404).json({ success: false, message: "User not found" });
      return;
    }

    const wanted = displayName.trim();
    if (isPlaceholderName(wanted)) {
      res.status(400).json({
        success: false,
        message: "Please choose a real name, not an auto-generated handle",
      });
      return;
    }
    const taken = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(
        and(
          sql`id != ${userId}`,
          sql`(lower(display_name) = ${wanted.toLowerCase()} OR lower(username) = ${wanted.toLowerCase()})`,
        ),
      )
      .limit(1);
    if (taken.length > 0) {
      res.status(409).json({
        success: false,
        message: "That name is already taken. Please choose another.",
      });
      return;
    }

    // Replacing a real name requires the password; a missing or placeholder one does not
    if (!isPlaceholderName(user.displayName, user.username)) {
      if (!currentPassword) {
        res.status(400).json({
          success: false,
          requiresPassword: true,
          message:
            "Please enter your current password to change your display name",
        });
        return;
      }

      const passwordValid = await bcrypt.compare(
        currentPassword,
        user.password,
      );
      if (!passwordValid) {
        res.status(403).json({
          success: false,
          message: "Current password is incorrect",
        });
        return;
      }
    }

    // Update display name
    await db
      .update(schema.users)
      .set({ displayName: displayName.trim() })
      .where(eq(schema.users.id, userId));

    res.json({
      success: true,
      message: user.displayName
        ? "Display name updated"
        : "Welcome aboard! Your name is set.",
      displayName: displayName.trim(),
    });
  }),
);

/**
 * POST /auth/account/change-password
 * Authenticated user changes their own password
 */
router.post(
  "/account/change-password",
  asyncHandler(async (req: Request, res: Response) => {
    const userId = (req as any).user?.userId;
    if (!userId) {
      res.status(401).json({ success: false, message: "Not authenticated" });
      return;
    }
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      res.status(400).json({
        success: false,
        message: "Both current and new password required",
      });
      return;
    }
    if (
      typeof newPassword !== "string" ||
      newPassword.length < 8 ||
      !/[A-Z]/.test(newPassword) ||
      !/[0-9]/.test(newPassword)
    ) {
      res.status(400).json({
        success: false,
        message:
          "New password must be at least 8 characters and include an uppercase letter and a number",
      });
      return;
    }
    const [user] = await db
      .select({
        password: schema.users.password,
        oauthProvider: schema.users.oauthProvider,
      })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
      .limit(1);
    if (!user) {
      res.status(404).json({ success: false, message: "User not found" });
      return;
    }
    if (user.oauthProvider) {
      res.status(400).json({
        success: false,
        message: `Cannot change password for ${user.oauthProvider} accounts`,
      });
      return;
    }
    const valid = await bcrypt.compare(currentPassword, user.password);
    if (!valid) {
      res
        .status(401)
        .json({ success: false, message: "Current password is incorrect" });
      return;
    }
    const hashed = await bcrypt.hash(newPassword, SALT_ROUNDS);
    await db
      .update(schema.users)
      .set({ password: hashed, mustChangePassword: false })
      .where(eq(schema.users.id, userId));

    // Revoke ALL sessions on password change (security best practice)
    try {
      await db
        .update(schema.activeSessions)
        .set({
          isRevoked: true,
          revokedAt: new Date(),
          revokedReason: "password_change",
        })
        .where(
          and(
            eq(schema.activeSessions.userId, userId),
            eq(schema.activeSessions.isRevoked, false),
          ),
        );
    } catch (e) {
      console.warn(
        "[SESSION] Failed to revoke sessions on password change:",
        e,
      );
    }

    res.json({ success: true, message: "Password changed successfully" });
  }),
);

// ═══════════════════════════════════════════════════════════════════════════════
// 🔐 SESSION MANAGEMENT — View, revoke, and manage active sessions
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * GET /auth/sessions
 * List all active sessions for the current user.
 * Returns device info, IP, location, and timestamps.
 */
router.get(
  "/sessions",
  asyncHandler(async (req: Request, res: Response) => {
    const userId = (req as any).user?.userId;
    if (!userId) {
      return res
        .status(401)
        .json({ success: false, message: "Not authenticated" });
    }
    const numericId =
      typeof userId === "string" ? parseInt(userId, 10) : userId;
    if (isNaN(numericId) || numericId === 0) {
      return res.json({ success: true, sessions: [] });
    }

    const sessions = await db
      .select({
        id: schema.activeSessions.id,
        device: schema.activeSessions.device,
        ip: schema.activeSessions.ip,
        country: schema.activeSessions.country,
        city: schema.activeSessions.city,
        isRevoked: schema.activeSessions.isRevoked,
        revokedReason: schema.activeSessions.revokedReason,
        lastActive: schema.activeSessions.lastActive,
        expiresAt: schema.activeSessions.expiresAt,
        createdAt: schema.activeSessions.createdAt,
      })
      .from(schema.activeSessions)
      .where(eq(schema.activeSessions.userId, numericId))
      .orderBy(sql`created_at DESC`)
      .limit(20);

    // Mark the current session
    const currentToken = getTokenFromRequest(req);
    const currentHash = currentToken ? hashToken(currentToken) : null;

    const enriched = await Promise.all(
      sessions.map(async (s) => {
        // Check if this is the current session by matching hash
        let isCurrent = false;
        if (currentHash) {
          const [match] = await db
            .select({ tokenHash: schema.activeSessions.tokenHash })
            .from(schema.activeSessions)
            .where(
              and(
                eq(schema.activeSessions.id, s.id),
                eq(schema.activeSessions.tokenHash, currentHash),
              ),
            )
            .limit(1);
          isCurrent = !!match;
        }
        return { ...s, isCurrent };
      }),
    );

    res.json({ success: true, sessions: enriched });
  }),
);

/**
 * POST /auth/logout-all
 * Revokes ALL sessions for the current user (including current).
 * Clears the auth cookie.
 */
router.post(
  "/logout-all",
  asyncHandler(async (req: Request, res: Response) => {
    const userId = (req as any).user?.userId;
    if (!userId) {
      return res
        .status(401)
        .json({ success: false, message: "Not authenticated" });
    }
    const numericId =
      typeof userId === "string" ? parseInt(userId, 10) : userId;
    if (!isNaN(numericId) && numericId > 0) {
      await db
        .update(schema.activeSessions)
        .set({
          isRevoked: true,
          revokedAt: new Date(),
          revokedReason: "logout_all",
        })
        .where(
          and(
            eq(schema.activeSessions.userId, numericId),
            eq(schema.activeSessions.isRevoked, false),
          ),
        );

      // Emit socket event to force-disconnect all tabs/devices
      try {
        const { getIO } = require("../websocket/socket-config");
        const io = getIO();
        if (io) {
          io.to(`user_${numericId}`).emit("force_logout", {
            reason: "All sessions revoked",
          });
        }
      } catch (e) {
        console.warn("[SESSION] Failed to emit force_logout:", e);
      }
    }

    clearAdminElevation(res);
    res.clearCookie("auth_token", { path: "/" });
    res.json({ success: true, message: "All sessions revoked" });
  }),
);

/**
 * POST /auth/logout/:sessionId
 * Revokes a specific session by its ID.
 */
router.post(
  "/logout/:sessionId",
  requireAuth(),
  asyncHandler(async (req: Request, res: Response) => {
    const userId = (req as any).user?.userId;
    if (!userId) {
      return res
        .status(401)
        .json({ success: false, message: "Not authenticated" });
    }
    const numericId =
      typeof userId === "string" ? parseInt(userId, 10) : userId;
    const sessionId = parseInt(req.params.sessionId, 10);

    if (isNaN(sessionId)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid session ID" });
    }

    // Only the configured owner can revoke somebody else's session.
    const whereConditions = [eq(schema.activeSessions.id, sessionId)];
    if (!isOwner(req.user)) {
      whereConditions.push(eq(schema.activeSessions.userId, numericId));
    }

    const result = await db
      .update(schema.activeSessions)
      .set({
        isRevoked: true,
        revokedAt: new Date(),
        revokedReason: "manual_revoke",
      })
      .where(and(...whereConditions))
      .returning({
        id: schema.activeSessions.id,
        userId: schema.activeSessions.userId,
      });

    if (result.length === 0) {
      return res
        .status(404)
        .json({ success: false, message: "Session not found" });
    }

    // Force-disconnect the revoked session's user via Socket.io
    try {
      const { getIO } = require("../websocket/socket-config");
      const io = getIO();
      if (io) {
        io.to(`user_${result[0].userId}`).emit("session_revoked", {
          sessionId,
          reason: "Session manually revoked",
        });
      }
    } catch (e) {
      console.warn("[SESSION] Failed to emit session_revoked:", e);
    }

    res.json({ success: true, message: "Session revoked" });
  }),
);

/**
 * GET /auth/admin/sessions
 * Admin-only: list all active sessions across all users.
 * Used for the admin session monitor panel.
 */
router.get(
  "/admin/sessions",
  asyncHandler(async (req: Request, res: Response) => {
    const userRole = (req as any).user?.role;
    if (!userRole || !["superuser", "admin", "moderator"].includes(userRole)) {
      return res.status(403).json({ success: false, message: "Forbidden" });
    }

    const sessions = await db.execute(sql`
      SELECT 
        s.id, s.user_id, s.device, s.ip, s.country, s.city,
        s.is_revoked, s.revoked_reason, s.last_active, s.expires_at, s.created_at,
        u.email, u.username, u.role
      FROM active_sessions s
      LEFT JOIN users u ON u.id = s.user_id
      WHERE s.is_revoked = false AND s.expires_at > NOW()
      ORDER BY s.last_active DESC
      LIMIT 100
    `);

    res.json({ success: true, sessions: sessions.rows || [] });
  }),
);

/**
 * GET /auth/account/preferences
 * Get current user's preferences (stored as user_settings with sector='account')
 */
router.get(
  "/account/preferences",
  asyncHandler(async (req: Request, res: Response) => {
    const userId = (req as any).user?.userId;
    if (!userId) {
      res.status(401).json({ success: false, message: "Not authenticated" });
      return;
    }
    const settings = await db
      .select()
      .from(schema.userSettings)
      .where(
        and(
          eq(schema.userSettings.userId, userId),
          eq(schema.userSettings.sector, "account"),
        ),
      );
    // Convert to a simple key-value object
    const prefs: Record<string, any> = {};
    for (const s of settings) {
      try {
        prefs[s.settingKey] =
          s.dataType === "boolean"
            ? s.settingValue === "true"
            : s.dataType === "number"
              ? Number(s.settingValue)
              : s.dataType === "json"
                ? JSON.parse(s.settingValue || "{}")
                : s.settingValue;
      } catch {
        prefs[s.settingKey] = s.settingValue;
      }
    }
    res.json({ success: true, preferences: prefs });
  }),
);

/**
 * PUT /auth/account/preferences
 * Save user preferences (bulk upsert)
 */
router.put(
  "/account/preferences",
  asyncHandler(async (req: Request, res: Response) => {
    const userId = (req as any).user?.userId;
    if (!userId) {
      res.status(401).json({ success: false, message: "Not authenticated" });
      return;
    }
    const { preferences } = req.body;
    if (!preferences || typeof preferences !== "object") {
      res
        .status(400)
        .json({ success: false, message: "preferences object required" });
      return;
    }
    // Upsert each preference key
    for (const [key, value] of Object.entries(preferences)) {
      const dataType =
        typeof value === "boolean"
          ? "boolean"
          : typeof value === "number"
            ? "number"
            : typeof value === "object"
              ? "json"
              : "string";
      const settingValue =
        typeof value === "object" ? JSON.stringify(value) : String(value);

      await db
        .insert(schema.userSettings)
        .values({
          userId,
          sector: "account",
          settingKey: key,
          settingValue,
          dataType,
        })
        .onConflictDoUpdate({
          target: [
            schema.userSettings.userId,
            schema.userSettings.sector,
            schema.userSettings.settingKey,
          ],
          set: { settingValue, dataType, updatedAt: new Date() },
        });
    }
    res.json({ success: true, message: "Preferences saved" });
  }),
);

/**
 * DELETE /auth/account
 * Soft-delete: user can request account deletion
 */
router.delete(
  "/account",
  asyncHandler(async (req: Request, res: Response) => {
    const userId = (req as any).user?.userId;
    if (!userId) {
      res.status(401).json({ success: false, message: "Not authenticated" });
      return;
    }
    // Soft delete: scramble email & username, mark as deactivated
    const scramble = `deleted_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    await db
      .update(schema.users)
      .set({
        email: `${scramble}@deleted.versoair.local`,
        username: scramble,
        role: "deleted",
        isVerified: false,
      })
      .where(eq(schema.users.id, userId));
    res.json({ success: true, message: "Account deleted" });
  }),
);

// ═══════════════════════════════════════════════════════════════════════════════
// �🔐 SUPERUSER ADMIN ENDPOINTS — credential & user management from Vault
// ═══════════════════════════════════════════════════════════════════════════════

/** Middleware: verify the caller is an authenticated superuser */
function requireSuperuser(req: Request, res: Response, next: Function) {
  const token = getTokenFromRequest(req);
  if (!token) {
    res.status(401).json({ success: false, message: "Not authenticated" });
    return;
  }
  try {
    const decoded = jwt.verify(token, getJwtSecret()) as any;
    if (decoded.role !== "superuser") {
      res
        .status(403)
        .json({ success: false, message: "Superuser role required" });
      return;
    }
    (req as any).superuserId = decoded.userId;
    next();
  } catch {
    res
      .status(401)
      .json({ success: false, message: "Invalid or expired token" });
  }
}

/**
 * GET /auth/admin/users
 * List all users with their account status (for Vault management panel)
 */
router.get(
  "/admin/users",
  requireSuperuser,
  asyncHandler(async (_req: Request, res: Response) => {
    const result = await db.execute(
      sql`SELECT id, username, email, role, is_verified, subscription_tier, subscription_status,
                 failed_login_attempts, locked_until, created_at
          FROM users ORDER BY id`,
    );
    res.json({
      success: true,
      users: result.rows.map((u: any) => ({
        id: u.id,
        username: u.username,
        email: u.email,
        role: u.role || "user",
        isVerified: u.is_verified,
        subscriptionTier: u.subscription_tier || "free",
        subscriptionStatus: u.subscription_status || "active",
        failedLoginAttempts: u.failed_login_attempts || 0,
        lockedUntil: u.locked_until,
        isLocked: u.locked_until
          ? new Date(u.locked_until) > new Date()
          : false,
        createdAt: u.created_at,
      })),
    });
  }),
);

/**
 * POST /auth/admin/unlock-user
 * Instantly unlock a locked account and reset failed attempts
 */
router.post(
  "/admin/unlock-user",
  requireSuperuser,
  asyncHandler(async (req: Request, res: Response) => {
    const { userId } = req.body;
    if (!userId) {
      res.status(400).json({ success: false, message: "userId is required" });
      return;
    }
    await db
      .update(schema.users)
      .set({ failedLoginAttempts: 0, lockedUntil: null })
      .where(eq(schema.users.id, Number(userId)));
    console.log(
      `[ADMIN] User ${userId} unlocked by superuser ${(req as any).superuserId}`,
    );
    res.json({ success: true, message: "Account unlocked" });
  }),
);

/**
 * POST /auth/admin/change-password
 * Superuser changes any user's password directly (no old password needed)
 */
router.post(
  "/admin/change-password",
  requireSuperuser,
  asyncHandler(async (req: Request, res: Response) => {
    const { userId, newPassword } = req.body;
    if (!userId || !newPassword) {
      res.status(400).json({
        success: false,
        message: "userId and newPassword are required",
      });
      return;
    }
    if (
      typeof newPassword !== "string" ||
      newPassword.length < 8 ||
      !/[A-Z]/.test(newPassword) ||
      !/[0-9]/.test(newPassword)
    ) {
      res.status(400).json({
        success: false,
        message:
          "Password must be at least 8 characters and include an uppercase letter and a number",
      });
      return;
    }
    const hashed = await bcrypt.hash(newPassword, SALT_ROUNDS);
    await db
      .update(schema.users)
      .set({ password: hashed, failedLoginAttempts: 0, lockedUntil: null })
      .where(eq(schema.users.id, Number(userId)));
    console.log(
      `[ADMIN] Password changed for user ${userId} by superuser ${(req as any).superuserId}`,
    );
    res.json({ success: true, message: "Password changed successfully" });
  }),
);

/**
 * POST /auth/admin/change-role
 * Superuser changes any user's role
 */
router.post(
  "/admin/change-role",
  requireSuperuser,
  asyncHandler(async (req: Request, res: Response) => {
    const { userId, newRole } = req.body;
    const ownerRoleError = ownerRoleMutationError(newRole);
    if (ownerRoleError) {
      res.status(403).json({ success: false, message: ownerRoleError });
      return;
    }
    const validRoles = [
      "admin",
      "moderator",
      "business_owner",
      "user",
    ];
    if (!userId || !newRole || !validRoles.includes(newRole)) {
      res.status(400).json({
        success: false,
        message: `userId and valid role required (${validRoles.join(", ")})`,
      });
      return;
    }
    if (String(userId) === req.user?.userId) {
      res.status(403).json({ success: false, message: "The platform owner's role cannot be changed." });
      return;
    }
    await db
      .update(schema.users)
      .set({ role: newRole })
      .where(eq(schema.users.id, Number(userId)));
    console.log(
      `[ADMIN] Role changed for user ${userId} to ${newRole} by superuser ${(req as any).superuserId}`,
    );
    res.json({ success: true, message: `Role changed to ${newRole}` });
  }),
);

/**
 * POST /auth/admin/verify-user
 * Superuser manually verifies a user's email
 */
router.post(
  "/admin/verify-user",
  requireSuperuser,
  asyncHandler(async (req: Request, res: Response) => {
    const { userId } = req.body;
    if (!userId) {
      res.status(400).json({ success: false, message: "userId is required" });
      return;
    }
    await db
      .update(schema.users)
      .set({ isVerified: true })
      .where(eq(schema.users.id, Number(userId)));
    console.log(
      `[ADMIN] User ${userId} verified by superuser ${(req as any).superuserId}`,
    );
    res.json({ success: true, message: "User verified" });
  }),
);

// ═══════════════════════════════════════════════════════════════════════════════
// 🎵 ARTIST PORTAL AUTH — Real JWT authentication for StreamRoyale artists
// ═══════════════════════════════════════════════════════════════════════════════

const artistRegisterSchema = z.object({
  email: z.string().email("Invalid email address").max(254),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128)
    .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
    .regex(/[0-9]/, "Password must contain at least one number"),
  stageName: z.string().min(1, "Stage name is required").max(100),
  legalName: z.string().max(200).optional(),
  genre: z.array(z.string()).max(3, "Maximum 3 genres").optional(),
  country: z.string().max(100).optional(),
  bio: z.string().max(2000).optional(),
  spotifyUrl: z.string().url().optional().or(z.literal("")),
  instagramHandle: z.string().max(100).optional(),
  artistRole: z
    .enum(["rapper", "composer", "dj", "producer", "singer", "sound_engineer"])
    .optional(),
});

const artistLoginSchema = z.union([
  z.object({
    email: z.string().email("Invalid email address").max(254),
    password: z.string().min(1, "Password is required").max(128),
  }),
  z.object({
    artistCode: z.string().min(3, "Artist code is required").max(100),
    password: z.string().max(128).optional(),
  }),
]);

// Failure throttle: per client IP (any code), plus a global cap on
// staff-code-shaped guesses so short codes cannot be brute-forced.
const CODE_FAIL_LIMIT = 8;
const STAFF_GLOBAL_FAIL_LIMIT = 40;
const CODE_FAIL_WINDOW_MS = 15 * 60 * 1000;
const STAFF_CODE_SHAPE = /^[A-Z]{3}-[0-9]{3}-[A-Z]{3}$/;
const STAFF_GLOBAL_KEY = "global|staff";
const codeFailures = new Map<string, { n: number; until: number }>();
const normalizeCode = (code: string) => code.trim().toUpperCase();
const isStaffShaped = (code: string) => STAFF_CODE_SHAPE.test(normalizeCode(code));
const codeKey = (req: Request, _code: string) => `${req.ip}`;
const failCount = (key: string): number => {
  const f = codeFailures.get(key);
  if (!f) return 0;
  if (f.until < Date.now()) {
    codeFailures.delete(key);
    return 0;
  }
  return f.n;
};
const codeBlocked = (key: string, code = ""): boolean =>
  failCount(key) >= CODE_FAIL_LIMIT ||
  (isStaffShaped(code) && failCount(STAFF_GLOBAL_KEY) >= STAFF_GLOBAL_FAIL_LIMIT);
const bump = (key: string) => {
  const n = failCount(key) + 1;
  codeFailures.set(key, { n, until: Date.now() + CODE_FAIL_WINDOW_MS });
  if (codeFailures.size > 5000) codeFailures.clear();
};
const codeFailed = (key: string, code = "") => {
  bump(key);
  if (isStaffShaped(code)) bump(STAFF_GLOBAL_KEY);
};

/**
 * POST /auth/artist/register
 * Create an artist account + artist_profiles row
 */
router.post(
  "/artist/register",
  registerLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = artistRegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ success: false, message: parsed.error.errors[0].message });
      return;
    }

    const {
      email,
      password,
      stageName,
      legalName,
      genre,
      country,
      bio,
      spotifyUrl,
      instagramHandle,
      artistRole,
    } = parsed.data;

    // Check duplicate email
    const existing = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, email.toLowerCase()))
      .limit(1);

    if (existing.length > 0) {
      res.status(409).json({
        success: false,
        message: "An account with this email already exists",
      });
      return;
    }

    const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);
    const derivedUsername = `artist_${email.split("@")[0]}`;

    // Create user with artist role + portal access
    const [newUser] = await db
      .insert(schema.users)
      .values({
        email: email.toLowerCase(),
        username: derivedUsername,
        password: hashedPassword,
        role: "artist",
        portalAccess: ["artist", "general"],
        isVerified: false,
      })
      .returning({
        id: schema.users.id,
        email: schema.users.email,
        role: schema.users.role,
      });

    let emailSent = false;
    try {
      const verificationToken = crypto.randomBytes(32).toString("hex");
      await db.insert(schema.verificationTokens).values({
        userId: newUser.id,
        token: verificationToken,
        type: "email_verification",
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours
      });
      emailSent = await sendVerificationEmail(
        email.toLowerCase(),
        verificationToken,
      );
    } catch (e) {
      console.error("[ARTIST AUTH] Failed to send verification email:", e);
    }

    // Determine league from country
    let leagueId: number | undefined;
    if (country) {
      try {
        const leagueResult = await db.execute(
          sql`SELECT id FROM regional_leagues LIMIT 1`,
        );
        // Auto-assign based on country — simplified mapping
        const countryLower = country.toLowerCase();
        let leagueName = "Americas"; // default
        const africaCountries = [
          "nigeria",
          "ghana",
          "kenya",
          "south africa",
          "senegal",
          "cameroon",
          "ethiopia",
          "tanzania",
          "morocco",
          "egypt",
          "algeria",
          "tunisia",
          "congo",
          "ivory coast",
          "uganda",
        ];
        const europeCountries = [
          "france",
          "germany",
          "uk",
          "united kingdom",
          "spain",
          "italy",
          "portugal",
          "netherlands",
          "belgium",
          "sweden",
          "norway",
          "denmark",
          "finland",
          "ireland",
          "austria",
          "switzerland",
          "poland",
          "czech",
          "romania",
          "greece",
        ];
        const asiaCountries = [
          "japan",
          "china",
          "korea",
          "india",
          "indonesia",
          "thailand",
          "vietnam",
          "philippines",
          "malaysia",
          "singapore",
          "australia",
          "new zealand",
          "pakistan",
          "bangladesh",
        ];
        const middleEastCountries = [
          "saudi",
          "uae",
          "qatar",
          "kuwait",
          "bahrain",
          "oman",
          "jordan",
          "lebanon",
          "israel",
          "turkey",
          "iran",
          "iraq",
        ];

        if (africaCountries.some((c) => countryLower.includes(c)))
          leagueName = "Africa";
        else if (europeCountries.some((c) => countryLower.includes(c)))
          leagueName = "Europe";
        else if (asiaCountries.some((c) => countryLower.includes(c)))
          leagueName = "Asia-Pacific";
        else if (middleEastCountries.some((c) => countryLower.includes(c)))
          leagueName = "Middle East";

        const league = await db.execute(
          sql`SELECT id FROM regional_leagues WHERE name = ${leagueName} LIMIT 1`,
        );
        if ((league.rows as any[]).length > 0) {
          leagueId = (league.rows[0] as any).id;
        }
      } catch (e) {
        // League table might not exist yet, skip
      }
    }

    // Create artist profile
    try {
      const artistCode = generateArtistCode(
        stageName,
        "discovery",
        new Date(),
        undefined,
        undefined,
        country || 0,
        "MOD",
        "x",
      );
      await db.insert(schema.artistProfiles).values({
        userId: newUser.id,
        stageName,
        legalName: legalName || null,
        genre: genre || [],
        country: country || null,
        bio: bio || null,
        spotifyUrl: spotifyUrl || null,
        instagramHandle: instagramHandle || null,
        artistRole: artistRole || null,
        leagueId: leagueId || null,
        payoutEmail: email.toLowerCase(),
        artistCode,
        division: "discovery",
        evaluationStatus: "pending",
        contractAccess: "none",
      });
    } catch (e) {
      // If artist_profiles table doesn't exist yet, continue — will be created on db:push
      console.warn("[ARTIST AUTH] Could not create artist profile:", e);
    }

    res.status(201).json({
      success: true,
      requiresVerification: true,
      emailSent,
      message: emailSent
        ? "Artist account created. Verify your email before signing in."
        : "Artist account created, but the verification email could not be sent. Your account remains unverified. Try resending once email delivery is available.",
      user: {
        id: newUser.id,
        email: newUser.email,
        role: "artist",
        stageName,
        genre: genre || [],
        country: country || null,
        artistCode: undefined as string | undefined,
      },
    });
  }),
);

/**
 * POST /auth/artist/login
 * Authenticate an artist and return JWT
 */
router.post(
  "/artist/login",
  loginLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = artistLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ success: false, message: parsed.error.errors[0].message });
      return;
    }

    const data = parsed.data;
    let user: any = null;
    let skipPasswordCheck = false;

    // ── Path 1: Regular artist code lookup ──
    if ("artistCode" in data) {
      const code = data.artistCode.trim();
      const throttleKey = codeKey(req, code);
      let profileDivision = "";
      if (codeBlocked(throttleKey, code)) {
        res.status(429).json({
          success: false,
          message: "Too many attempts. Try again later.",
        });
        return;
      }
      if (matchGeoAdminStaffCode(code)) {
        codeFailed(throttleKey, code);
        res.status(403).json({
          success: false,
          message:
            "GeoAdmin staff codes can only be used on the GeoAdmin sign-in form.",
        });
        return;
      }
      // Look up artist by code in artist_profiles
      try {
        const profiles = await db
          .select()
          .from(schema.artistProfiles)
          .where(eq(schema.artistProfiles.artistCode, code))
          .limit(1);
        if (profiles.length > 0) {
          const [foundUser] = await db
            .select()
            .from(schema.users)
            .where(eq(schema.users.id, profiles[0].userId))
            .limit(1);
          if (foundUser) {
            user = foundUser;
            skipPasswordCheck = true;
            profileDivision = String(profiles[0].division || "discovery");
          }
        }
      } catch (e) {
        // artist_profiles table might not have artistCode column yet
      }
      if (!user) {
        // Also check gate_username field as fallback
        const [byGate] = await db
          .select()
          .from(schema.users)
          .where(eq(schema.users.gateUsername, code))
          .limit(1);
        if (byGate) {
          user = byGate;
          skipPasswordCheck = true;
        }
      }
      if (user?.role === "superuser") {
        codeFailed(throttleKey, code);
        res.status(401).json({
          success: false,
          message: "Owner accounts must use email, password, and an authenticator code.",
        });
        return;
      }
      if (!user) {
        codeFailed(throttleKey, code);
        res.status(401).json({
          success: false,
          message: "Code artiste invalide. Vérifiez le format exact.",
        });
        return;
      }
      // Password-free code sign-in is a merit perk of the top artist divisions.
      const codeOnlyDivisions = ["elite", "signed", "legend"];
      const isStaffAccount = [
        "admin",
        "moderator",
        "superuser",
        "tsr",
      ].includes(user.role);
      const needsPassword =
        isStaffAccount ||
        (profileDivision !== "" &&
          !codeOnlyDivisions.includes(profileDivision.toLowerCase()));
      if (needsPassword) {
        const pwd = "password" in data ? data.password : undefined;
        const ok =
          !!pwd && !!user.password && (await bcrypt.compare(pwd, user.password));
        if (!ok) {
          codeFailed(throttleKey, code);
          res.status(401).json({
            success: false,
            message:
              "This code requires your account password. Code-only sign-in is reserved for Elite, Signed and Legend artists.",
          });
          return;
        }
      }
    }
    // ── Path 3: Standard email + password ──
    else if ("email" in data && "password" in data) {
      const { email, password } = data;
      const [foundUser] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, email.toLowerCase()))
        .limit(1);
      if (!foundUser) {
        res
          .status(401)
          .json({ success: false, message: "Invalid email or password" });
        return;
      }
      user = foundUser;

      // Check lockout
      if (user.lockedUntil && new Date(user.lockedUntil) > new Date()) {
        const remaining = Math.ceil(
          (new Date(user.lockedUntil).getTime() - Date.now()) / 1000,
        );
        res.status(423).json({
          success: false,
          message: `Account temporarily locked. Try again in ${remaining} seconds.`,
        });
        return;
      }

      // Verify password
      const valid = await bcrypt.compare(password, user.password);
      if (!valid) {
        const attempts = (user.failedLoginAttempts || 0) + 1;
        const updates: any = { failedLoginAttempts: attempts };
        if (attempts >= MAX_FAILED_ATTEMPTS) {
          updates.lockedUntil = new Date(Date.now() + LOCK_DURATION_MS);
        }
        await db
          .update(schema.users)
          .set(updates)
          .where(eq(schema.users.id, user.id));
        res
          .status(401)
          .json({ success: false, message: "Invalid email or password" });
        return;
      }

      if (!user.isVerified && !isSuperadmin(email)) {
        res.status(403).json({
          success: false,
          requiresVerification: true,
          message:
            "Your password is correct, but this account must verify its email before signing in.",
          email: user.email,
        });
        return;
      }

      // Reset failed attempts
      await db
        .update(schema.users)
        .set({ failedLoginAttempts: 0, lockedUntil: null })
        .where(eq(schema.users.id, user.id));
    } else {
      res
        .status(400)
        .json({ success: false, message: "Email or artist code required" });
      return;
    }

    if (user.role === "superuser") {
      res.status(403).json({
        success: false,
        code: "OWNER_USE_SECURE_SIGN_IN",
        message:
          "Owner accounts must sign in with their email, password, and authenticator code.",
      });
      return;
    }

    if (!user.isVerified && !isSuperadmin(user.email)) {
      res.status(403).json({
        success: false,
        requiresVerification: true,
        message: "Please verify your email before logging in.",
        email: user.email,
      });
      return;
    }

    // ── Common: Generate token and respond ──
    const effectiveRole = normalizeAccountRoleFromEmail(
      user.email,
      user.role === "artist" ? "artist" : user.role || "user",
    );

    let artistProfile: any = null;
    try {
      const profiles = await db
        .select()
        .from(schema.artistProfiles)
        .where(eq(schema.artistProfiles.userId, user.id))
        .limit(1);
      if (profiles.length > 0) artistProfile = profiles[0];
    } catch (e) {
      /* Table might not exist */
    }

    const token = jwt.sign(
      { userId: user.id, email: user.email, role: effectiveRole },
      getJwtSecret(),
      { expiresIn: JWT_EXPIRES_IN },
    );

    setAuthCookie(res, token);
    await createSession(user.id, token, req, { revokeOthers: true });

    let capabilities: any = null;
    try {
      capabilities = await computeUserCapabilities(user.id);
    } catch (e) {
      console.warn("[AUTH] Could not compute capabilities on artist login:", e);
    }

    const displayName = user.displayName || null;

    res.json({
      success: true,
      message: skipPasswordCheck
        ? "Artist code login successful"
        : "Artist login successful",
      token,
      needsDisplayName: isPlaceholderName(displayName, user.username),
      user: {
        id: String(user.id),
        email: user.email,
        name: displayName || artistProfile?.stageName || user.username || null,
        role: effectiveRole,
        stageName: artistProfile?.stageName || user.username,
        genre: artistProfile?.genre || [],
        country: artistProfile?.country || null,
        badgeTier: artistProfile?.currentBadgeTier || 1,
        walletBalance: artistProfile?.walletBalance || "0.00",
        lifetimeStreams: artistProfile?.lifetimeStreams || 0,
        leagueId: artistProfile?.leagueId || null,
        portals: capabilities?.portals || ["general", "artist"],
      },
    });
  }),
);

// ═══════════════════════════════════════════════════════════════════════════════
// 🎫 SUBSCRIBER AUTH — Premium/GeoAdmin subscribers with self-registration
// ═══════════════════════════════════════════════════════════════════════════════

const subscriberLoginSchema = z.object({
  email: z.string().email("Invalid email format"),
  password: z.string().min(1, "Password is required"),
});

/**
 * POST /auth/subscriber/register
 * Create a subscriber account with a chosen subscription tier
 */
router.post(
  "/subscriber/register",
  registerLimiter,
  (_req: Request, res: Response) => {
    res.status(503).json({
      success: false,
      message:
        "New GeoAdmin subscriptions are unavailable until plan terms and a payment-confirmed enrollment flow are ready.",
      code: "SUBSCRIPTION_ENROLLMENT_UNAVAILABLE",
    });
  },
);

/**
 * POST /auth/subscriber/login
 * Authenticate a subscriber
 */
router.post(
  "/subscriber/login",
  loginLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = subscriberLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ success: false, message: parsed.error.errors[0].message });
      return;
    }

    const { email, password } = parsed.data;

    const [user] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, email.toLowerCase()))
      .limit(1);

    if (!user) {
      res
        .status(401)
        .json({ success: false, message: "Invalid email or password" });
      return;
    }

    // Check lockout
    if (user.lockedUntil && new Date(user.lockedUntil) > new Date()) {
      const remaining = Math.ceil(
        (new Date(user.lockedUntil).getTime() - Date.now()) / 1000,
      );
      res.status(423).json({
        success: false,
        message: `Account temporarily locked. Try again in ${remaining} seconds.`,
      });
      return;
    }

    const valid = await bcrypt.compare(password, user.password);
    if (!valid) {
      const attempts = (user.failedLoginAttempts || 0) + 1;
      const updates: any = { failedLoginAttempts: attempts };
      if (attempts >= MAX_FAILED_ATTEMPTS) {
        updates.lockedUntil = new Date(Date.now() + LOCK_DURATION_MS);
      }
      await db
        .update(schema.users)
        .set(updates)
        .where(eq(schema.users.id, user.id));
      res
        .status(401)
        .json({ success: false, message: "Invalid email or password" });
      return;
    }

    // Check email verification — subscribers must verify (superadmin bypasses)
    if (!user.isVerified && !isSuperadmin(email)) {
      res.status(403).json({
        success: false,
        requiresVerification: true,
        message:
          "Please verify your email before logging in. Check your inbox for the verification link.",
        email: user.email,
      });
      return;
    }

    // Reset failed attempts
    await db
      .update(schema.users)
      .set({ failedLoginAttempts: 0, lockedUntil: null })
      .where(eq(schema.users.id, user.id));

    // --- TSR whitelist check for subscriber login ---
    let effectiveSubRole = user.role || "user";
    if (effectiveSubRole === "superuser") {
      res.status(403).json({
        success: false,
        code: "OWNER_USE_SECURE_SIGN_IN",
        message:
          "Owner accounts must sign in with their email, password, and authenticator code.",
      });
      return;
    }

    if (
      effectiveSubRole === "user" &&
      ["max", "enterprise"].includes(user.subscriptionTier || "")
    ) {
      const tsrOk = await isTsrWhitelisted(user.email);
      if (tsrOk) {
        effectiveSubRole = "tsr";
        // Persist TSR role to DB
        await db
          .update(schema.users)
          .set({ role: "tsr" })
          .where(eq(schema.users.id, user.id));
        console.log(`[AUTH] TSR role granted to subscriber ${user.email}`);
      }
    }

    const token = jwt.sign(
      {
        userId: user.id,
        email: user.email,
        role: effectiveSubRole,
        subscriptionTier: user.subscriptionTier || "free",
      },
      getJwtSecret(),
      { expiresIn: JWT_EXPIRES_IN },
    );

    setAuthCookie(res, token);
    await createSession(user.id, token, req, { revokeOthers: true });

    // Compute capabilities for unified portal access
    let capabilitiesSub: any = null;
    try {
      capabilitiesSub = await computeUserCapabilities(user.id);
    } catch (e) {
      console.warn(
        "[AUTH] Could not compute capabilities on subscriber login:",
        e,
      );
    }

    const displayNameSub = user.displayName || null;

    res.json({
      success: true,
      message: "Subscriber login successful",
      token,
      needsDisplayName: isPlaceholderName(displayNameSub, user.username),
      user: {
        id: String(user.id),
        email: user.email,
        name: displayNameSub || user.username || null,
        role: effectiveSubRole,
        subscriptionTier: user.subscriptionTier || "free",
        subscriptionStatus: user.subscriptionStatus || "active",
        premiumExpiresAt: user.premiumExpiresAt,
        portals: capabilitiesSub?.portals || ["general"],
      },
    });
  }),
);

// ═══════════════════════════════════════════════════════════════════════════════
// 💬 COMMUNITY AUTH — Blog/Community members with self-registration
// ═══════════════════════════════════════════════════════════════════════════════

const communityRegisterSchema = z.object({
  email: z.string().email("Invalid email format"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128)
    .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
    .regex(/[0-9]/, "Password must contain at least one number"),
  displayName: z.string().min(2, "Display name must be at least 2 characters"),
  interests: z.array(z.string()).optional(),
  accountType: z.enum(["community", "artisan"]).optional(),
});

const communityLoginSchema = z.object({
  email: z.string().email("Invalid email format"),
  password: z.string().min(1, "Password is required"),
  rememberMe: z.boolean().optional(),
});

/**
 * POST /auth/community/register
 * Create a community member account for blog/community access
 */
router.post(
  "/community/register",
  registerLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = communityRegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ success: false, message: parsed.error.errors[0].message });
      return;
    }

    const {
      email,
      password,
      displayName,
      interests,
      accountType = "community",
    } = parsed.data;

    // Check duplicate email
    const existing = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.email, email.toLowerCase()))
      .limit(1);

    if (existing.length > 0) {
      res.status(409).json({
        success: false,
        message: "An account with this email already exists",
      });
      return;
    }

    const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);
    const derivedUsername = `community_${email.split("@")[0]}`;

    // Create user with community role
    // Note: displayName stored in username prefix since firstName doesn't exist in schema
    const [newUser] = await db
      .insert(schema.users)
      .values({
        email: email.toLowerCase(),
        username: derivedUsername,
        password: hashedPassword,
        role: "user",
        subscriptionTier: "free", // community members start free
        portalAccess:
          accountType === "artisan"
            ? ["general", "community", "artisan"]
            : ["general", "community"],
        isVerified: false,
      })
      .returning({
        id: schema.users.id,
        email: schema.users.email,
        role: schema.users.role,
      });

    let emailSent = false;
    try {
      const verificationToken = crypto.randomBytes(32).toString("hex");
      await db.insert(schema.verificationTokens).values({
        userId: newUser.id,
        token: verificationToken,
        type: "email_verification",
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours
      });
      emailSent = await sendVerificationEmail(
        email.toLowerCase(),
        verificationToken,
      );
    } catch (e) {
      console.error("[COMMUNITY AUTH] Failed to send verification email:", e);
    }

    res.status(201).json({
      success: true,
      requiresVerification: true,
      emailSent,
      message: emailSent
        ? "Account created. Verify your email before signing in."
        : "Account created, but the verification email could not be sent. Your account remains unverified. Try resending once email delivery is available.",
      user: {
        id: newUser.id,
        email: newUser.email,
        displayName,
        role: "user",
      },
    });
  }),
);

/**
 * POST /auth/community/login
 * Authenticate a community member
 */
router.post(
  "/community/login",
  loginLimiter,
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = communityLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ success: false, message: parsed.error.errors[0].message });
      return;
    }

    const { email, password, rememberMe } = parsed.data;

    const [user] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.email, email.toLowerCase()))
      .limit(1);

    if (!user) {
      res
        .status(401)
        .json({ success: false, message: "Invalid email or password" });
      return;
    }

    // Check lockout
    if (user.lockedUntil && new Date(user.lockedUntil) > new Date()) {
      const remaining = Math.ceil(
        (new Date(user.lockedUntil).getTime() - Date.now()) / 1000,
      );
      res.status(423).json({
        success: false,
        message: `Account temporarily locked. Try again in ${remaining} seconds.`,
      });
      return;
    }

    const valid = await bcrypt.compare(password, user.password);
    if (!valid) {
      const attempts = (user.failedLoginAttempts || 0) + 1;
      const updates: any = { failedLoginAttempts: attempts };
      if (attempts >= MAX_FAILED_ATTEMPTS) {
        updates.lockedUntil = new Date(Date.now() + LOCK_DURATION_MS);
      }
      await db
        .update(schema.users)
        .set(updates)
        .where(eq(schema.users.id, user.id));
      res
        .status(401)
        .json({ success: false, message: "Invalid email or password" });
      return;
    }

    if (user.role === "superuser") {
      res.status(403).json({
        success: false,
        code: "OWNER_USE_SECURE_SIGN_IN",
        message:
          "Owner accounts must sign in with their email, password, and authenticator code.",
      });
      return;
    }

    // Verify credentials before revealing whether this account needs email verification.
    if (!user.isVerified && !isSuperadmin(email)) {
      res.status(403).json({
        success: false,
        requiresVerification: true,
        message:
          "Your password is correct, but this account must verify its email before signing in. Check your inbox or request a new verification link.",
        email: user.email,
      });
      return;
    }

    // Reset failed attempts
    await db
      .update(schema.users)
      .set({ failedLoginAttempts: 0, lockedUntil: null })
      .where(eq(schema.users.id, user.id));

    const token = jwt.sign(
      { userId: user.id, email: user.email, role: user.role || "user" },
      getJwtSecret(),
      { expiresIn: rememberMe ? "30d" : JWT_EXPIRES_IN },
    );

    setAuthCookie(res, token, rememberMe);
    await createSession(user.id, token, req, { revokeOthers: true });

    // Compute capabilities for unified portal access
    let capabilitiesComm: any = null;
    try {
      capabilitiesComm = await computeUserCapabilities(user.id);
    } catch (e) {
      console.warn(
        "[AUTH] Could not compute capabilities on community login:",
        e,
      );
    }

    const displayNameComm = user.displayName || null;

    res.json({
      success: true,
      message: "Community login successful",
      token,
      needsDisplayName: isPlaceholderName(displayNameComm, user.username),
      user: {
        id: String(user.id),
        email: user.email,
        name: displayNameComm || user.username || null,
        role: user.role,
        portals: capabilitiesComm?.portals || ["general", "community"],
      },
    });
  }),
);

// ─── TSR Whitelist Management (Admin-only) ────────────────────────────────

/**
 * GET /auth/tsr/whitelist
 * List all TSR whitelist entries (admin/superuser only)
 */
router.get(
  "/tsr/whitelist",
  requireAuth(["admin", "superuser"]),
  asyncHandler(async (req: Request, res: Response) => {
    const entries = await db.execute(
      sql`SELECT tw.id, tw.email, tw.is_active, tw.granted_at, tw.granted_by,
                 u.username AS granted_by_name
          FROM tsr_whitelist tw
          LEFT JOIN users u ON u.id = tw.granted_by
          ORDER BY tw.granted_at DESC`,
    );
    res.json({ success: true, entries: entries.rows });
  }),
);

/**
 * POST /auth/tsr/whitelist
 * Add an email to the TSR whitelist
 */
router.post(
  "/tsr/whitelist",
  requireAuth(["admin", "superuser"]),
  asyncHandler(async (req: Request, res: Response) => {
    const { email } = req.body;
    if (!email || typeof email !== "string") {
      res.status(400).json({ success: false, message: "Email is required" });
      return;
    }

    const normalizedEmail = email.toLowerCase().trim();

    // Check if already exists
    const existing = await db.execute(
      sql`SELECT id, is_active FROM tsr_whitelist WHERE email = ${normalizedEmail} LIMIT 1`,
    );

    if (existing.rows?.length) {
      const entry = existing.rows[0] as any;
      if (entry.is_active) {
        res
          .status(409)
          .json({ success: false, message: "Email already whitelisted" });
        return;
      }
      // Re-activate
      await db.execute(
        sql`UPDATE tsr_whitelist SET is_active = true, granted_by = ${(req as any).user.userId}, granted_at = NOW()
            WHERE id = ${entry.id}`,
      );
      res.json({
        success: true,
        message: "TSR whitelist entry re-activated",
        reactivated: true,
      });
      return;
    }

    await db.insert(schema.tsrWhitelist).values({
      email: normalizedEmail,
      grantedBy: (req as any).user.userId,
    });

    res.json({ success: true, message: "Email added to TSR whitelist" });
  }),
);

/**
 * DELETE /auth/tsr/whitelist/:email
 * Remove an email from the TSR whitelist + revoke all their sessions + reset role
 */
router.delete(
  "/tsr/whitelist/:email",
  requireAuth(["admin", "superuser"]),
  asyncHandler(async (req: Request, res: Response) => {
    const email = req.params.email.toLowerCase().trim();

    // Deactivate whitelist entry
    await db.execute(
      sql`UPDATE tsr_whitelist SET is_active = false WHERE email = ${email}`,
    );

    // Find the user and reset their role from "tsr" back to "user"
    const userResult = await db.execute(
      sql`SELECT id FROM users WHERE email = ${email} AND role = 'tsr' LIMIT 1`,
    );
    const targetUser = userResult.rows?.[0] as any;

    if (targetUser) {
      // Reset role
      await db
        .update(schema.users)
        .set({ role: "user" })
        .where(eq(schema.users.id, targetUser.id));

      // Revoke all active sessions (instant kick)
      await db
        .update(schema.activeSessions)
        .set({
          isRevoked: true,
          revokedAt: new Date(),
          revokedReason: "tsr_revoked",
        })
        .where(
          and(
            eq(schema.activeSessions.userId, targetUser.id),
            eq(schema.activeSessions.isRevoked, false),
          ),
        );

      console.log(
        `[TSR] Revoked TSR access for ${email} (user ${targetUser.id}) — sessions invalidated`,
      );
    }

    res.json({
      success: true,
      message: `TSR access revoked for ${email}`,
      sessionsRevoked: !!targetUser,
    });
  }),
);

// ─────────────────────────────────────────────────────────────────────────
// STEP-UP VERIFICATION — Email code for sensitive portal linking
// ─────────────────────────────────────────────────────────────────────────

// In-memory code store (TTL-based) — replace with Redis in production
const stepUpCodes = new Map<
  number,
  { code: string; expiresAt: number; purpose: string }
>();

/**
 * POST /auth/step-up/request
 * Sends a 6-digit verification code to the user's email
 */
router.post(
  "/step-up/request",
  requireAuth(),
  asyncHandler(async (req: Request, res: Response) => {
    const userId = (req as any).user?.userId;
    const { purpose } = req.body; // e.g. "link-contractor", "link-business"

    if (!userId) return res.status(401).json({ error: "Not authenticated" });

    // Get user email
    const userResult = await db.execute(
      sql`SELECT email, display_name FROM users WHERE id = ${userId}`,
    );
    const user = userResult.rows?.[0] as any;
    if (!user?.email)
      return res.status(400).json({ error: "No email on file" });

    // Generate 6-digit code
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes

    // Store (overwrite previous)
    stepUpCodes.set(userId, {
      code,
      expiresAt,
      purpose: purpose || "verification",
    });

    // Send email
    try {
      const { sendEmail } = await import("../services/email-service");
      await sendEmail(
        user.email,
        "Verso Air — Verification Code",
        `
          <div style="font-family: sans-serif; max-width: 400px; margin: 0 auto; padding: 24px;">
            <h2 style="color: #1a1a2e;">Verification Code</h2>
            <p>Hi ${user.display_name || "there"},</p>
            <p>Your verification code for <strong>${purpose || "portal access"}</strong>:</p>
            <div style="background: #f0f0f5; padding: 16px; border-radius: 12px; text-align: center; margin: 16px 0;">
              <span style="font-size: 32px; letter-spacing: 8px; font-weight: bold; color: #1a1a2e;">${code}</span>
            </div>
            <p style="color: #666; font-size: 13px;">This code expires in 10 minutes. Do not share it.</p>
            <p style="color: #999; font-size: 11px;">— Verso Air Security</p>
          </div>
        `,
      );
    } catch (emailErr) {
      console.warn("[StepUp] Email send failed:", emailErr);
      // In dev, log the code so testing still works
      if (process.env.NODE_ENV === "development") {
        console.log(`[StepUp] DEV CODE for user ${userId}: ${code}`);
      }
    }

    res.json({
      success: true,
      message: "Verification code sent to your email",
    });
  }),
);

/**
 * POST /auth/step-up/verify
 * Verify the 6-digit code
 */
router.post(
  "/step-up/verify",
  requireAuth(),
  asyncHandler(async (req: Request, res: Response) => {
    const userId = (req as any).user?.userId;
    const { code } = req.body;

    if (!userId) return res.status(401).json({ error: "Not authenticated" });
    if (!code) return res.status(400).json({ error: "Code is required" });

    const stored = stepUpCodes.get(userId);
    if (!stored) {
      return res
        .status(400)
        .json({ error: "No verification pending. Request a new code." });
    }

    if (Date.now() > stored.expiresAt) {
      stepUpCodes.delete(userId);
      return res
        .status(400)
        .json({ error: "Code expired. Request a new one." });
    }

    if (stored.code !== code.toString().trim()) {
      return res.status(400).json({ error: "Invalid code" });
    }

    // Code is valid — clean up
    stepUpCodes.delete(userId);

    res.json({
      success: true,
      verified: true,
      purpose: stored.purpose,
      message: "Step-up verification successful",
    });
  }),
);

export default router;

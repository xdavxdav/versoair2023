import { Router, Request, Response } from "express";
import type { PoolClient } from "pg";
import { db, pool } from "../db";
import { validateBusinessCategory } from "../services/business-validation";
import { and, eq } from "drizzle-orm";
import { businesses, businessOwners, auditLogs, users } from "@shared/schema";
import { requireAuth, requireAdminPanel } from "../middleware/auth";
import { generateBusinessPDF, renderBusinessPDF } from "../services/pdf-generator";
import {
  sendBusinessApprovalRequestEmail,
  sendBusinessApprovedEmail,
  sendBusinessRejectedEmail,
} from "../services/email-service";
import {
  publicBusinessVisibilitySql,
  requestedOrDefaultCountryCode,
} from "../utils/business-visibility";
import {
  BUSINESS_HAS_ACTIVE_OWNER_SQL,
  PUBLIC_BUSINESS_LIST_SELECT_SQL,
  toPublicBusinessListRow,
} from "../utils/public-business-list-fields";
import {
  buildBulkUpdateStatement,
  parseBulkBusinessUpdates,
} from "../utils/business-bulk-update";

import {
  approveBusiness,
  cleanNote,
} from "../services/business-verification";
import { numericRouteParam } from "../middleware/numeric-route-param";
import {
  canEditFiche,
  ficheFromRow,
  ficheStorage,
  readFiche,
} from "@shared/fiche-technique";

const router = Router();
router.param("id", numericRouteParam);

// ─── Cached column existence checks (production DB may lag behind schema) ───
const _bizColCache: Record<string, boolean | null> = {};
async function bizHasColumn(col: string): Promise<boolean> {
  if (_bizColCache[col] !== undefined && _bizColCache[col] !== null)
    return _bizColCache[col]!;
  try {
    await pool.query(`SELECT ${col} FROM businesses LIMIT 0`);
    _bizColCache[col] = true;
  } catch {
    _bizColCache[col] = false;
  }
  return _bizColCache[col]!;
}

async function requireBusinessOwnerOrStaff(
  req: Request,
  res: Response,
  businessId: string,
): Promise<boolean> {
  const result = await pool.query(
    `SELECT b.owner_id,
            EXISTS (
              SELECT 1 FROM business_owners bo
               WHERE bo.business_id = b.id AND bo.user_id = $2
                 AND bo.status = 'active'
            ) AS is_owner
       FROM businesses b WHERE b.id = $1`,
    [businessId, Number(req.user?.userId ?? req.user?.id)],
  );
  const business = result.rows[0];
  if (!business) {
    res.status(404).json({ success: false, error: "Business not found" });
    return false;
  }

  const requesterId = Number(req.user?.userId ?? req.user?.id);
  const isStaff = ["admin", "moderator", "superuser"].includes(
    req.user?.role || "",
  );
  if (
    !isStaff &&
    (!requesterId ||
      (Number(business.owner_id) !== requesterId && !business.is_owner))
  ) {
    res.status(403).json({
      success: false,
      error: "You do not have access to this business",
    });
    return false;
  }
  return true;
}

async function ensureBusinessDetailTables(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS business_services (
      id SERIAL PRIMARY KEY,
      business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      price DECIMAL(10,2),
      category VARCHAR(50),
      description TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    )
  `);

  await pool.query(`
    ALTER TABLE business_reviews
    ADD COLUMN IF NOT EXISTS title TEXT
  `);
}

// ============================================================================
// COUNTRIES ENDPOINT
// ============================================================================

// GET available countries (for country toggle filter)
router.get("/api/countries", async (_req: Request, res: Response) => {
  try {
    const result = await pool.query(
      "SELECT id, name, code FROM countries ORDER BY name ASC",
    );
    res.json({ success: true, data: result.rows });
  } catch (error) {
    console.error("Error fetching countries:", error);
    res
      .status(500)
      .json({ success: false, error: "Failed to fetch countries" });
  }
});

// GET detected country for current request (best-effort)
router.get("/api/location/country", async (req: Request, res: Response) => {
  const normalizeCode = (value?: string | null) => {
    const code = (value || "").trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(code) && code !== "XX" && code !== "ZZ") {
      return code;
    }
    return "";
  };

  try {
    // 1) Prefer platform-provided headers (Cloudflare/Vercel/etc.)
    const headerCandidates = [
      req.header("cf-ipcountry"),
      req.header("x-vercel-ip-country"),
      req.header("x-country-code"),
      req.header("x-country"),
    ];

    for (const candidate of headerCandidates) {
      const code = normalizeCode(candidate);
      if (code) {
        return res.json({ success: true, countryCode: code, source: "header" });
      }
    }

    // 2) Fallback: resolve from client IP using ipwho.is
    const forwardedFor = req.header("x-forwarded-for") || "";
    const ipFromHeader = forwardedFor.split(",")[0]?.trim();
    const candidateIp = ipFromHeader || req.ip || "";

    if (candidateIp) {
      const ip = candidateIp.replace(/^::ffff:/, "");

      // Skip loopback/private IPs — they won't resolve to a real country
      const isPrivate =
        ip === "127.0.0.1" ||
        ip === "::1" ||
        ip === "localhost" ||
        ip.startsWith("10.") ||
        ip.startsWith("192.168.") ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(ip);

      if (!isPrivate) {
        const encodedIp = encodeURIComponent(ip);
        const response = await fetch(
          `https://ipwho.is/${encodedIp}?fields=success,country_code`,
          { signal: AbortSignal.timeout(4000) },
        );

        if (response.ok) {
          const data = await response.json();
          const code = normalizeCode(data?.country_code);
          if (data?.success && code) {
            return res.json({
              success: true,
              countryCode: code,
              source: "ip",
            });
          }
        }
      }
    }

    // 3) Final fallback: use api.country.is (works server-side, no auth needed)
    //    Note: ipwho.is blocks server-side requests on free plan with "CORS not supported"
    try {
      const response = await fetch("https://api.country.is", {
        signal: AbortSignal.timeout(4000),
      });
      if (response.ok) {
        const data = await response.json();
        const code = normalizeCode(data?.country);
        if (code) {
          return res.json({
            success: true,
            countryCode: code,
            source: "server-ip",
          });
        }
      }
    } catch {
      /* ignore — return empty below */
    }

    return res.status(200).json({ success: false, countryCode: "" });
  } catch (error) {
    console.warn("Country detection failed:", error);
    return res.status(200).json({ success: false, countryCode: "" });
  }
});

// GET detailed IP geolocation data (for location panel)
router.get("/api/location/ip-data", async (req: Request, res: Response) => {
  try {
    // Get client IP from headers or request object
    const forwardedFor = req.header("x-forwarded-for") || "";
    const ipFromHeader = forwardedFor.split(",")[0]?.trim();
    const candidateIp = ipFromHeader || req.ip || "";
    const ip = candidateIp.replace(/^::ffff:/, "");

    // Try ipwho.is (HTTPS-friendly, works in all environments)
    try {
      const response = await fetch(
        `https://ipwho.is/${ip}?fields=success,ip,city,region,region_code,country,country_code,postal,latitude,longitude,connection`,
        { signal: AbortSignal.timeout(4000) },
      );

      if (response.ok) {
        const data = await response.json();
        if (data?.success) {
          return res.json({
            success: true,
            ip: data.ip,
            city: data.city || "Unknown",
            region: data.region || "Unknown",
            region_code: data.region_code || "",
            country_code: data.country_code || "Unknown",
            postal: data.postal || "Unknown",
            latitude: data.latitude || 0,
            longitude: data.longitude || 0,
            org:
              data?.connection?.org || data?.connection?.isp || "Unknown ISP",
            source: "ipwho.is",
          });
        }
      }
    } catch (error) {
      console.warn("ipwho.is lookup failed:", error);
    }

    // All providers failed - return minimal data
    return res.status(200).json({
      success: false,
      ip: ip || "unknown",
      city: "Unknown",
      region: "Unknown",
      country_code: "Unknown",
      postal: "Unknown",
      latitude: 0,
      longitude: 0,
      org: "Unknown ISP",
    });
  } catch (error) {
    console.error("Location data error:", error);
    res
      .status(500)
      .json({ success: false, error: "Failed to get location data" });
  }
});

// ============================================================================
// BUSINESSES ENDPOINTS
// ============================================================================

// GET all businesses with pagination and filtering
router.get(
  ["/api/businesses", "/api/businesses/search"],
  (req: Request, res: Response, next) => {
    if (req.query.includeUnverified === "true") {
      return requireAuth(["admin", "moderator", "superuser"])(req, res, next);
    }
    if (req.query.userId || req.query.ownerId) {
      return requireAuth()(req, res, next);
    }
    next();
  },
  async (req: Request, res: Response) => {
  try {
    const {
      page = 1,
      limit = 50,
      search = req.query.q || "",
      location: locationFilter = "",
      category = "",
      categoryId = "",
      categoryIds = "",
      sectorId = "",
      sectorSlug = "",
      categoryName = "",
      isActive = "",
      sortBy = "created_at",
      order = "DESC",
      countryCode = "",
      cityId = "",
    } = req.query;

    const offset = ((Number(page) - 1) * Number(limit)) as number;

    const isStaff = ["admin", "moderator", "superuser"].includes(
      req.user?.role || "",
    );
    const sortOrder = String(order).toUpperCase() === "ASC" ? "ASC" : "DESC";
    const userIdFilter = req.query.userId || req.query.ownerId;
    const requestedOwnerId = userIdFilter ? Number(userIdFilter) : null;
    const authenticatedUserId = Number(req.user?.userId);
    if (
      requestedOwnerId !== null &&
      (!Number.isSafeInteger(requestedOwnerId) ||
        (!isStaff && requestedOwnerId !== authenticatedUserId))
    ) {
      return res.status(403).json({
        success: false,
        error: "You may only view businesses owned by your account",
      });
    }

    // Public listings include only active, verified businesses. Staff can opt
    // into the pending queue explicitly; owners can still view their own records.
    let whereClause = "WHERE 1=1";
    const params: any[] = [];
    if (!isStaff && requestedOwnerId === null) {
      whereClause += ` AND ${publicBusinessVisibilitySql("b", requestedOrDefaultCountryCode(req))}`;
    }

    if (search) {
      // Use full-text search with ts_rank when search_vector exists,
      // fallback to ILIKE for short queries or partial matches
      const searchTerm = String(search).trim();
      if (searchTerm.length >= 3) {
        whereClause +=
          " AND (to_tsvector('simple', COALESCE(b.name,'') || ' ' || COALESCE(b.description,'')) @@ plainto_tsquery('simple', $" +
          (params.length + 1) +
          ") OR b.name ILIKE $" +
          (params.length + 2) +
          ")";
        params.push(searchTerm);
        params.push(`${searchTerm}%`);
      } else {
        whereClause +=
          " AND (b.name ILIKE $" +
          (params.length + 1) +
          " OR b.description ILIKE $" +
          (params.length + 1) +
          ")";
        params.push(`${searchTerm}%`);
      }
    }

    if (locationFilter) {
      whereClause +=
        " AND (b.location ILIKE $" +
        (params.length + 1) +
        " OR b.address ILIKE $" +
        (params.length + 1) +
        " OR b.city_name ILIKE $" +
        (params.length + 1) +
        " OR r.name ILIKE $" +
        (params.length + 1) +
        ")";
      params.push(`%${locationFilter}%`);
    }

    const parsedCityId = Number(cityId);
    if (cityId && Number.isInteger(parsedCityId) && parsedCityId > 0) {
      whereClause +=
        " AND (b.city_id = $" +
        (params.length + 1) +
        " OR (b.city_id IS NULL AND (EXISTS (SELECT 1 FROM cities c WHERE c.id = $" +
        (params.length + 1) +
        " AND lower(trim(COALESCE(b.city_name, ''))) = lower(trim(c.name))) OR EXISTS (SELECT 1 FROM neighbourhoods n WHERE n.city_id = $" +
        (params.length + 1) +
        " AND lower(trim(COALESCE(b.city_name, ''))) = lower(trim(n.name))))))";
      params.push(parsedCityId);
    }

    // Support both 'category' (from dashboard-admin) and 'categoryId' (legacy)
    const effectiveCategoryId = category || categoryId;
    if (effectiveCategoryId) {
      whereClause += " AND b.category_id = $" + (params.length + 1);
      params.push(effectiveCategoryId);
    }

    // categoryIds: filter by multiple specific subcategory IDs (comma-separated)
    if (categoryIds) {
      const ids = String(categoryIds)
        .split(",")
        .map(Number)
        .filter((n) => !isNaN(n));
      if (ids.length > 0) {
        const placeholders = ids
          .map((_, i) => "$" + (params.length + 1 + i))
          .join(", ");
        whereClause += " AND b.category_id IN (" + placeholders + ")";
        params.push(...ids);
      }
    }

    // sectorId: filter by parent category — returns all businesses whose
    // category_id belongs to a subcategory under this parent, OR matches the
    // parent itself.
    if (sectorId) {
      whereClause +=
        " AND (b.category_id IN (SELECT id FROM business_categories WHERE parent_id = $" +
        (params.length + 1) +
        ") OR b.category_id = $" +
        (params.length + 1) +
        ")";
      params.push(Number(sectorId));
    }

    // sectorSlug: same parent-or-self match as sectorId, keyed by category slug.
    if (sectorSlug) {
      whereClause +=
        " AND b.category_id IN (SELECT c.id FROM business_categories c WHERE c.slug = $" +
        (params.length + 1) +
        " OR c.parent_id IN (SELECT p.id FROM business_categories p WHERE p.slug = $" +
        (params.length + 1) +
        "))";
      params.push(String(sectorSlug));
    }

    // categoryName: filter by category name (ILIKE match on the joined
    // business_categories table). Useful when the caller knows the category
    // name but not its numeric ID.
    if (categoryName) {
      whereClause += " AND bc.name ILIKE $" + (params.length + 1);
      params.push(`${categoryName}%`);
    }

    if (isActive !== "") {
      whereClause += " AND b.is_active = $" + (params.length + 1);
      params.push(isActive === "true");
    }

    if (countryCode) {
      whereClause +=
        " AND UPPER(b.country_code) = UPPER($" + (params.length + 1) + ")";
      params.push(String(countryCode));
    }

    // userId / ownerId filter — fetch businesses owned by a specific user
    if (userIdFilter) {
      whereClause +=
        " AND (b.owner_id = $" +
        (params.length + 1) +
        " OR EXISTS (SELECT 1 FROM business_owners bo WHERE bo.business_id = b.id AND bo.user_id = $" +
        (params.length + 1) +
        " AND bo.status = 'active'))";
      params.push(requestedOwnerId);
    }

    // Verified-only filter (used by sector pages "Vérifié" dropdown)
    const verifiedFilter = req.query.verified || req.query.status;
    if (verifiedFilter === "true" || verifiedFilter === "verified") {
      whereClause += " AND b.is_verified = true";
    }

    // Minimum rating filter
    const minRatingParam = req.query.min_rating || req.query.minRating;
    if (minRatingParam) {
      const minRat = parseFloat(String(minRatingParam));
      if (!isNaN(minRat) && minRat > 0) {
        whereClause +=
          " AND CAST(b.rating AS numeric) >= $" + (params.length + 1);
        params.push(minRat);
      }
    }

    // Tier filter
    const tierFilter = req.query.tier;
    if (
      tierFilter &&
      ["free", "premium", "enterprise"].includes(String(tierFilter))
    ) {
      whereClause += " AND b.tier = $" + (params.length + 1);
      params.push(String(tierFilter));
    }

    // Validate sortBy to prevent SQL injection
    const allowedSortFields = [
      "created_at",
      "name",
      "rating",
      "reviews",
      "category_id",
      "verified_first",
    ];
    const sortField = allowedSortFields.includes(String(sortBy))
      ? sortBy
      : "created_at";

    const countQuery = `
      SELECT COUNT(*) as total 
      FROM businesses b
      LEFT JOIN business_categories bc ON b.category_id = bc.id
      LEFT JOIN regions r ON b.region_id = r.id
      ${whereClause}
    `;

    // 🛸 Growth Engine: Tier-weighted ranking algorithm
    // Joins owner's subscription tier and applies ranking multiplier:
    // enterprise(1) → max(2) → verified(3) → essential(4) → free(5)
    //
    // Dynamically include columns that may not exist on production yet
    const optionalCols = [
      "is_advertiser",
      "is_premium",
      "verified_at",
      "popularity_score",
      "pdf_path",
      "approval_status",
      "logo_url",
    ];
    const colChecks = await Promise.all(
      optionalCols.map(async (c) => ({
        col: c,
        exists: await bizHasColumn(c),
      })),
    );
    const extraSelect = colChecks
      .filter((c) => c.exists)
      .map((c) => `b.${c.col}`)
      .join(", ");
    const extraSelectClause = extraSelect ? `, ${extraSelect}` : "";

    const hasOwner = await bizHasColumn("owner_id");
    const ownerJoin = hasOwner ? "LEFT JOIN users u ON b.owner_id = u.id" : "";
    const ownerTierSelect = hasOwner
      ? ", COALESCE(u.subscription_tier, 'free') as owner_tier"
      : ", 'free' as owner_tier";
    // Whether an owner exists, never who: owner_id itself stays private.
    const isClaimedSelect = hasOwner
      ? `, ${BUSINESS_HAS_ACTIVE_OWNER_SQL} as is_claimed`
      : ", NULL::boolean as is_claimed";
    const claimableSelect = hasOwner
      ? `, (NOT ${BUSINESS_HAS_ACTIVE_OWNER_SQL} AND b.is_active = true) as claimable`
      : ", false::boolean as claimable";
    const tierOrder = hasOwner
      ? `CASE COALESCE(u.subscription_tier, 'free')
          WHEN 'enterprise' THEN 1
          WHEN 'max'        THEN 2
          WHEN 'verified'   THEN 3
          WHEN 'essential'  THEN 4
          WHEN 'free'       THEN 5
          ELSE 5
        END ASC,`
      : "";

    const dataQuery = `
      SELECT 
        b.id, b.name, b.category_id, b.description, 
        b.location, b.address, b.phone, b.email,
        b.rating, b.reviews, b.tags, b.latitude, b.longitude,
        b.country_code, b.city_name, b.region_id,
        r.name as region_name,
        b.featured, b.is_active,
        b.is_verified, b.website,
        CASE WHEN b.is_verified THEN 'verified' ELSE 'unverified' END as verification_status,
        b.created_at, b.updated_at,
        bc.name as category_name
        ${ownerTierSelect}
        ${isClaimedSelect}
        ${claimableSelect}
        ${extraSelectClause}
      FROM businesses b
      LEFT JOIN business_categories bc ON b.category_id = bc.id
      LEFT JOIN regions r ON b.region_id = r.id
      ${ownerJoin}
      ${whereClause}
      ORDER BY
        b.featured DESC NULLS LAST,
        ${sortField === "verified_first" ? "b.is_verified DESC NULLS LAST," : ""}
        CASE COALESCE(b.tier, 'free')
          WHEN 'enterprise' THEN 0
          WHEN 'premium' THEN 1
          ELSE 2
        END ASC,
        ${tierOrder}
        b.${sortField === "verified_first" ? "rating" : sortField} ${sortOrder}
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `;

    const [countResult, dataResult] = await Promise.all([
      pool.query(countQuery, params),
      pool.query(dataQuery, [...params, limit, offset]),
    ]);

    const total = countResult.rows[0]?.total || 0;

    res.json({
      success: true,
      data: dataResult.rows,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.ceil(total / Number(limit)),
      },
    });
  } catch (error) {
    console.error("Error fetching businesses:", error);
    res.status(500).json({
      success: false,
      error: "Failed to fetch businesses",
      details: (error as Error).message,
    });
  }
  },
);

/**
 * GET pending businesses (for admin dashboard review)
 * Declared before /api/businesses/:id, otherwise "pending" is read as a business id.
 */
router.get(
  "/api/businesses/pending",
  requireAuth(["admin", "moderator"]),
  async (_req: Request, res: Response) => {
    try {
      const result = await pool.query(
        `SELECT b.*, bc.name as category_name, u.username as submitted_by_username
           FROM businesses b
           LEFT JOIN business_categories bc ON b.category_id = bc.id
           LEFT JOIN users u ON b.submitted_by = u.id
           WHERE b.approval_status = 'pending'
           ORDER BY b.created_at DESC`,
      );

      res.json({ success: true, data: result.rows, count: result.rows.length });
    } catch (error) {
      console.error("Error fetching pending businesses:", error);
      res.status(500).json({
        success: false,
        error: "Failed to fetch pending businesses",
      });
    }
  },
);

// GET single business
router.get(
  "/api/businesses/:id",
  (req: Request, res: Response, next) => {
    if (req.query.includeUnverified === "true") {
      return requireAuth(["admin", "moderator", "superuser"])(req, res, next);
    }
    next();
  },
  async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const includeUnverified =
      req.query.includeUnverified === "true" &&
      ["admin", "moderator", "superuser"].includes(req.user?.role || "");

    // Keep the core business profile available even when optional detail
    // tables have not been provisioned in an older production database.
    // Sector is the main category; sub-categories reach it through parent_id.
    const result = await pool.query(
      `
      SELECT b.*, bc.name as category_name, sec.slug as sector_slug,
        u.subscription_tier as owner_tier,
        ${BUSINESS_HAS_ACTIVE_OWNER_SQL} as is_claimed,
        (NOT ${BUSINESS_HAS_ACTIVE_OWNER_SQL} AND b.is_active = true) as claimable
      FROM businesses b
      LEFT JOIN business_categories bc ON b.category_id = bc.id
      LEFT JOIN business_categories sec ON sec.id = COALESCE(bc.parent_id, bc.id)
      LEFT JOIN users u ON b.owner_id = u.id
      WHERE b.id = $1
        AND ($2::boolean OR (${publicBusinessVisibilitySql("b")}))
    `,
      [id, includeUnverified],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Business not found",
        },
      );
    }

    const PUBLIC_BUSINESS_DETAIL_FIELDS = [
      "id",
      "name",
      "category_id",
      "category_name",
      "sector_slug",
      "description",
      "location",
      "address",
      "city_name",
      "country_code",
      "region_id",
      "region_name",
      "phone",
      "email",
      "website",
      "latitude",
      "longitude",
      "rating",
      "reviews",
      "tags",
      "featured",
      "is_active",
      "is_verified",
      "is_claimed",
      "claimable",
      "verification_status",
      "created_at",
      "updated_at",
      "is_advertiser",
      "logo_url",
      "cover_url",
      "business_type",
      "pdf_path",
      "approval_status",
    ];

    const publicBusiness = Object.fromEntries(
      PUBLIC_BUSINESS_DETAIL_FIELDS.flatMap((field) => {
        const value = result.rows[0][field];
        return value !== undefined && value !== null ? [[field, value]] : [];
      }),
    );

    await ensureBusinessDetailTables();

    // The fiche is content the owner chose to publish; it is re-validated on the
    // way out so legacy or hand-edited rows cannot leak unexpected shapes.
    const { opening_hours, social_links, ...sector_data } = ficheFromRow(
      result.rows[0],
    );
    const business: {
      [key: string]: any;
      services: any[];
      reviews: any[];
    } = {
      ...publicBusiness,
      tier: result.rows[0].owner_tier || "free",
      sector_data,
      opening_hours,
      social_links,
      services: [],
      reviews: [],
    };

    try {
      const services = await pool.query(
        `SELECT id, name, price, category
         FROM business_services
         WHERE business_id = $1
         ORDER BY id ASC`,
        [id],
      );
      business.services = services.rows;
    } catch (error) {
      console.warn(
        "Optional business_services table unavailable:",
        (error as Error).message,
      );
    }

    try {
      const reviews = await pool.query(
        `SELECT id, rating, title, content
         FROM business_reviews
         WHERE business_id = $1
         ORDER BY id DESC`,
        [id],
      );
      business.reviews = reviews.rows;
    } catch (error) {
      console.warn(
        "Optional business_reviews table unavailable:",
        (error as Error).message,
      );
    }

    res.json({
      success: true,
      data: business,
    });
  } catch (error) {
    console.error("Error fetching business:", error);
    res.status(500).json({
      success: false,
      error: "Failed to fetch business",
      details: (error as Error).message,
    });
  }
});

// Whether the signed-in user may edit this business's fiche. Kept apart from the
// public GET so a stale session cookie can never break a public page.
router.get(
  "/api/businesses/:id/fiche/access",
  requireAuth(),
  async (req: Request, res: Response) => {
    try {
      const { rows } = await pool.query(
        `SELECT b.owner_id,
                EXISTS (
                  SELECT 1 FROM business_owners bo
                   WHERE bo.business_id = b.id AND bo.user_id = $2
                     AND bo.status = 'active'
                ) AS is_owner
           FROM businesses b WHERE b.id = $1`,
        [req.params.id, Number(req.user?.userId ?? req.user?.id)],
      );
      if (rows.length === 0) {
        return res
          .status(404)
          .json({ success: false, error: "Business not found" });
      }
      const actorId = Number(req.user?.userId ?? req.user?.id);
      res.json({
        success: true,
        canEdit: canEditFiche(
          { id: req.user?.userId ?? req.user?.id, role: req.user?.role },
          rows[0],
        ),
        // Logo and cover uploads are owner-only, so staff who can edit the fiche still see no media menu.
        ownsBusiness:
          (rows[0].owner_id !== null && Number(rows[0].owner_id) === actorId) ||
          rows[0].is_owner === true,
      });
    } catch (error) {
      console.error("Error checking fiche access:", error);
      res.status(500).json({ success: false, error: "Failed to check access" });
    }
  },
);

// The editor's starting point: includes unapproved businesses, so it needs the same right.
router.get(
  "/api/businesses/:id/fiche",
  requireAuth(),
  async (req: Request, res: Response) => {
    try {
      const { rows } = await pool.query(
        `SELECT b.owner_id, b.attributes, b.opening_hours, b.social_links,
                EXISTS (
                  SELECT 1 FROM business_owners bo
                   WHERE bo.business_id = b.id AND bo.user_id = $2
                     AND bo.status = 'active'
                ) AS is_owner
           FROM businesses b WHERE b.id = $1`,
        [req.params.id, Number(req.user?.userId ?? req.user?.id)],
      );
      if (rows.length === 0) {
        return res
          .status(404)
          .json({ success: false, error: "Business not found" });
      }
      const actor = {
        id: req.user?.userId ?? req.user?.id,
        role: req.user?.role,
      };
      if (!canEditFiche(actor, rows[0])) {
        return res.status(403).json({
          success: false,
          error: "You can only edit the fiche of your own business",
        });
      }
      res.json({ success: true, data: ficheFromRow(rows[0]) });
    } catch (error) {
      console.error("Error loading fiche:", error);
      res.status(500).json({ success: false, error: "Failed to load fiche" });
    }
  },
);

// Replace a business's fiche. The owner or staff only; invalid input is refused
// whole rather than silently trimmed, and the change is audited.
router.put(
  "/api/businesses/:id/fiche",
  requireAuth(),
  async (req: Request, res: Response) => {
    const businessId = Number(req.params.id);
    const actorId = Number(req.user?.userId ?? req.user?.id);
    if (!Number.isInteger(actorId) || actorId <= 0) {
      return res
        .status(401)
        .json({ success: false, error: "Authenticated user required" });
    }
    const { value, errors } = readFiche(req.body);
    try {
      const saved = await db.transaction(async (tx) => {
        const [current] = await tx
          .select({
            ownerId: businesses.ownerId,
            attributes: businesses.attributes,
            openingHours: businesses.openingHours,
            socialLinks: businesses.socialLinks,
          })
          .from(businesses)
          .where(eq(businesses.id, businessId))
          .for("update");
        if (!current) return { status: 404 as const };
        if (
          !canEditFiche(
            { id: actorId, role: req.user?.role },
            {
              owner_id: current.ownerId,
              is_owner:
                (
                  await tx
                    .select({ id: businessOwners.id })
                    .from(businessOwners)
                    .where(
                      and(
                        eq(businessOwners.businessId, businessId),
                        eq(businessOwners.userId, actorId),
                        eq(businessOwners.status, "active"),
                      ),
                    )
                    .limit(1)
                ).length > 0,
            },
          )
        ) {
          return { status: 403 as const };
        }
        if (errors.length > 0) return { status: 400 as const };

        const stored = ficheStorage(value);
        const attributes = {
          ...((current.attributes as Record<string, unknown> | null) ?? {}),
          sectorData: stored.sectorData,
        };
        await tx
          .update(businesses)
          .set({
            attributes: attributes as any,
            openingHours: stored.openingHours,
            socialLinks: stored.socialLinks,
            updatedAt: new Date(),
          })
          .where(eq(businesses.id, businessId));
        await tx.insert(auditLogs).values({
          userId: actorId,
          action: "UPDATE_BUSINESS_FICHE",
          entityType: "business",
          entityId: String(businessId),
          changes: {
            before: ficheFromRow({
              attributes: current.attributes,
              opening_hours: current.openingHours,
              social_links: current.socialLinks,
            }),
            after: value,
          },
          ipAddress: String(req.headers["x-forwarded-for"] || req.ip || "unknown"),
        });
        return { status: 200 as const };
      });

      if (saved.status === 404) {
        return res
          .status(404)
          .json({ success: false, error: "Business not found" });
      }
      if (saved.status === 403) {
        return res.status(403).json({
          success: false,
          error: "You can only edit the fiche of your own business",
        });
      }
      if (saved.status === 400) {
        return res.status(400).json({
          success: false,
          error: errors[0],
          details: errors,
        });
      }
      res.json({ success: true, data: value });
    } catch (error) {
      console.error("Error saving fiche:", error);
      res.status(500).json({ success: false, error: "Failed to save fiche" });
    }
  },
);

// CREATE business
router.post(
  "/api/businesses",
  requireAuth(["admin", "moderator"]),
  async (req: Request, res: Response) => {
  try {
    const {
      name,
      categoryId,
      description,
      location,
      address,
      phone,
      email,
      latitude,
      longitude,
      countryCode,
      cityName,
      regionId,
      regionName,
      businessType,
      tags = [],
      isActive = true,
    } = req.body;

    if (!name || !categoryId) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields: name, categoryId",
      });
    }

    const result = await pool.query(
      `
      INSERT INTO businesses 
      (name, category_id, description, location, address, phone, email, latitude, longitude, country_code, city_name, region_id, business_type, tags, is_active, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, NOW(), NOW())
      RETURNING *
    `,
      [
        name,
        categoryId,
        description || null,
        location || null,
        address || null,
        phone || null,
        email || null,
        latitude || null,
        longitude || null,
        countryCode || null,
        cityName || null,
        regionId ? Number(regionId) : null,
        businessType || null,
        JSON.stringify(tags),
        isActive,
      ],
    );

    res.status(201).json({
      success: true,
      data: result.rows[0],
      message: "Business created successfully",
    });
  } catch (error) {
    console.error("Error creating business:", error);
    res.status(500).json({
      success: false,
      error: "Failed to create business",
      details: (error as Error).message,
    });
  }
  },
);

// UPDATE business
router.put(
  "/api/businesses/:id",
  requireAuth(["admin", "moderator"]),
  async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const businessId = parseInt(id);
    const actorId = Number(req.user?.id);
    if (!Number.isFinite(actorId) || actorId <= 0) {
      return res.status(401).json({
        success: false,
        error: "Authenticated user required",
      });
    }
    const ipAddress = req.headers["x-forwarded-for"] || req.ip || "unknown";

    // Transaction: Get old data, update, and audit log in one go
    const result = await db.transaction(async (tx) => {
      // 1. Get the current state (for audit "before" snapshot)
      const [oldData] = await tx
        .select()
        .from(businesses)
        .where(eq(businesses.id, businessId));

      if (!oldData) {
        throw new Error("Business not found");
      }

      // 2. Prepare the update payload (only non-undefined fields)
      const updatePayload: any = {};
      const allowedFields = [
        "name",
        "description",
        "phone",
        "email",
        "address",
        "countryCode",
        "cityName",
        "isActive",
        "rating",
        "isAdvertiser",
        "isVerified",
        "approvalStatus",
        "adBalance",
        "attributes",
        "tags",
      ];

      for (const field of allowedFields) {
        if (field in req.body && req.body[field] !== undefined) {
          updatePayload[field] = req.body[field];
        }
      }

      if (Object.keys(updatePayload).length === 0) {
        throw new Error("No fields to update");
      }

      // Handle category change with validation
      if (req.body.categoryId !== undefined) {
        const validation = await validateBusinessCategory({
          id: businessId,
          name: updatePayload.name || oldData.name,
          description: updatePayload.description || oldData.description,
          category_id: req.body.categoryId,
        });

        if (!validation.isValid) {
          throw new Error(
            `Category validation failed: ${validation.errors.join(", ")}`,
          );
        }

        updatePayload.categoryId = req.body.categoryId;
      }

      // 3. Perform the update
      const [updatedBusiness] = await tx
        .update(businesses)
        .set({ ...updatePayload, updatedAt: new Date() })
        .where(eq(businesses.id, businessId))
        .returning({
          id: businesses.id,
          name: businesses.name,
          categoryId: businesses.categoryId,
          description: businesses.description,
          email: businesses.email,
          phone: businesses.phone,
          address: businesses.address,
          isActive: businesses.isActive,
          rating: businesses.rating,
          createdAt: businesses.createdAt,
        });

      // 4. Log the change to auditLogs
      await tx.insert(auditLogs).values({
        userId: actorId,
        action: "UPDATE_BUSINESS_PROFILE",
        entityType: "business",
        entityId: businessId.toString(),
        changes: {
          before: oldData,
          after: updatedBusiness,
          fields: Object.keys(updatePayload),
        },
        ipAddress: String(ipAddress),
      });

      return updatedBusiness;
    });

    res.json({
      success: true,
      data: result,
      message: "Business updated successfully with audit trail",
    });
  } catch (error: any) {
    console.error("Error updating business:", error);
    res.status(error.message === "Business not found" ? 404 : 400).json({
      success: false,
      error: error.message || "Failed to update business",
    });
  }
  },
);

// DELETE business
router.delete(
  "/api/businesses/:id",
  requireAuth(["admin"]),
  async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const result = await pool.query(
      "DELETE FROM businesses WHERE id = $1 RETURNING id",
      [id],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Business not found",
        },
      );
    }

    res.json({
      success: true,
      message: "Business deleted successfully",
      deletedId: result.rows[0].id,
    });
  } catch (error) {
    console.error("Error deleting business:", error);
    res.status(500).json({
      success: false,
      error: "Failed to delete business",
      details: (error as Error).message,
    });
  }
});

// GET business statistics
router.get(
  "/api/businesses/stats/summary",
  async (req: Request, res: Response) => {
    try {
      const result = await pool.query(`
      SELECT 
        COUNT(*) as total_businesses,
        COUNT(CASE WHEN is_active THEN 1 END) as active_businesses,
        COUNT(CASE WHEN is_advertiser THEN 1 END) as advertisers,
        ROUND(AVG(rating)::numeric, 2) as avg_rating,
        ROUND(MAX(rating)::numeric, 2) as max_rating,
        COUNT(DISTINCT category_id) as total_categories,
        SUM(reviews) as total_reviews
      FROM businesses b
      WHERE ${publicBusinessVisibilitySql("b", requestedOrDefaultCountryCode(req))}
    `);

      res.json({
        success: true,
        data: result.rows[0],
      });
    } catch (error) {
      console.error("Error fetching business stats:", error);
      res.status(500).json({
        success: false,
        error: "Failed to fetch statistics",
        details: (error as Error).message,
      });
    }
  },
);

// GET businesses by category
router.get(
  "/api/businesses/category/:categoryId",
  async (req: Request, res: Response) => {
    try {
      const { categoryId } = req.params;
      const { limit = 100 } = req.query;

      // 🛸 Growth Engine: Tier-weighted ranking for category browsing
      const result = await pool.query(
        `
        SELECT 
          ${PUBLIC_BUSINESS_LIST_SELECT_SQL},
          bc.name as category_name
        FROM businesses b
        LEFT JOIN business_categories bc ON b.category_id = bc.id
        LEFT JOIN users u ON b.owner_id = u.id
        WHERE b.category_id = $1
          AND ${publicBusinessVisibilitySql("b", requestedOrDefaultCountryCode(req))}
        ORDER BY
          CASE COALESCE(u.subscription_tier, 'free')
            WHEN 'enterprise' THEN 1
            WHEN 'max'        THEN 2
            WHEN 'verified'   THEN 3
            WHEN 'essential'  THEN 4
            WHEN 'free'       THEN 5
            ELSE 5
          END ASC,
          b.rating DESC NULLS LAST
        LIMIT $2
      `,
        [categoryId, limit],
      );

      res.json({
        success: true,
        data: result.rows.map(toPublicBusinessListRow),
        count: result.rows.length,
      });
    } catch (error) {
      console.error("Error fetching businesses by category:", error);
      res.status(500).json({
        success: false,
        error: "Failed to fetch businesses",
        details: (error as Error).message,
      });
    }
  },
);

// BULK UPDATE businesses (transaction-wrapped). Admin Panel members only
// (owner or invited Admin with the GeoAdmin code); columns come from an
// allowlist and every value is a bound parameter.
router.post(
  "/api/businesses/bulk/update",
  requireAdminPanel,
  async (req: Request, res: Response) => {
    const parsed = parseBulkBusinessUpdates(req.body?.updates);
    if (!parsed.ok) {
      return res.status(400).json({ success: false, error: parsed.message });
    }

    let client: PoolClient | undefined;
    try {
      const categoryIds = [
        ...new Set(
          parsed.updates.flatMap((update) =>
            update.categoryId === undefined ? [] : [update.categoryId],
          ),
        ),
      ];
      if (categoryIds.length > 0) {
        const found = await pool.query(
          "SELECT id FROM business_categories WHERE id = ANY($1::int[])",
          [categoryIds],
        );
        const known = new Set(found.rows.map((row) => row.id));
        const unknown = categoryIds.filter((id) => !known.has(id));
        if (unknown.length > 0) {
          return res.status(400).json({
            success: false,
            error: `Category validation failed: unknown category ${unknown.join(", ")}`,
          });
        }
      }

      client = await pool.connect();
      await client.query("BEGIN");

      let updatedCount = 0;
      for (const update of parsed.updates) {
        const statement = buildBulkUpdateStatement(update);
        const result = await client.query(statement.text, statement.values);
        if (result.rows.length > 0) updatedCount++;
      }

      await client.query("COMMIT");

      res.json({
        success: true,
        updated: updatedCount,
        message: `${updatedCount} businesses updated`,
      });
    } catch (error) {
      await client?.query("ROLLBACK").catch(() => undefined);
      console.error("Error bulk updating businesses:", error);
      res.status(500).json({
        success: false,
        error: "Failed to bulk update businesses",
      });
    } finally {
      client?.release();
    }
  },
);

// GET database table statistics
router.get("/api/database/tables", async (req: Request, res: Response) => {
  try {
    const result = await pool.query(`
      SELECT 
        schemaname,
        tablename,
        n_live_tup as row_count
      FROM pg_stat_user_tables
      WHERE schemaname = 'public'
      ORDER BY tablename ASC
    `);

    const tables = result.rows.map((row: any) => ({
      table_name: row.tablename,
      row_count: parseInt(row.row_count),
    }));

    res.json({
      success: true,
      tables,
      total_tables: tables.length,
    });
  } catch (error) {
    console.error("Error fetching table stats:", error);
    res.status(500).json({
      success: false,
      error: "Failed to fetch table statistics",
      details: (error as Error).message,
    });
  }
});

// ============================================================================
// BUSINESS APPROVAL WORKFLOW (GeoAdmin → SupUser/SuperUser review)
// ============================================================================

/**
 * SUBMIT business for approval (GeoAdmin users)
 * Creates the business with approval_status='pending',
 * auto-generates a PDF, and emails the admin SMTP address.
 */
router.post(
  "/api/businesses/submit",
  requireAuth(["admin", "moderator"]),
  async (req: Request, res: Response) => {
  try {
    const {
      name,
      categoryId,
      description,
      location,
      address,
      phone,
      email,
      latitude,
      longitude,
      countryCode,
      cityName,
      businessType,
      tags = [],
      username, // ignored for actor identity (derived from auth)
    } = req.body;
    const actorId = Number(req.user?.id);
    if (!Number.isFinite(actorId) || actorId <= 0) {
      return res.status(401).json({
        success: false,
        error: "Authenticated user required",
      });
    }

    if (!name || !categoryId) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields: name, categoryId",
      });
    }

    // 1. Insert the business with approval_status = 'pending'
    const insertResult = await pool.query(
      `INSERT INTO businesses
         (name, category_id, description, location, address, phone, email,
          latitude, longitude, country_code, city_name, business_type, tags, is_active,
          approval_status, submitted_by, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,false,
                 'pending',$14,NOW(),NOW())
         RETURNING *`,
      [
        name,
        categoryId,
        description || null,
        location || null,
        address || null,
        phone || null,
        email || null,
        latitude || null,
        longitude || null,
        countryCode || null,
        cityName || null,
        businessType || null,
        JSON.stringify(tags),
        actorId,
      ],
    );

    const newBusiness = insertResult.rows[0];

    // 2. Look up category name for the PDF / email
    let categoryName = "";
    try {
      const catResult = await pool.query(
        "SELECT name FROM business_categories WHERE id = $1",
        [categoryId],
      );
      categoryName = catResult.rows[0]?.name || "";
    } catch {
      /* ignore */
    }

    // 3. Generate the registration PDF
    let pdfPath: string | undefined;
    try {
      pdfPath = await generateBusinessPDF({
        id: newBusiness.id,
        name,
        categoryName,
        description,
        address,
        cityName,
        countryCode,
        phone,
        email,
        submittedBy:
          (typeof username === "string" && username.trim()) ||
          req.user?.email ||
          "GeoAdmin User",
        submittedAt: new Date().toISOString(),
      });

      // Save PDF path back to the record
      await pool.query("UPDATE businesses SET pdf_path = $1 WHERE id = $2", [
        pdfPath,
        newBusiness.id,
      ]);
    } catch (pdfErr) {
      console.error("[SUBMIT] PDF generation failed:", pdfErr);
    }

    // 4. Send approval-request email to admin SMTP address
    const adminEmail =
      process.env.ADMIN_EMAIL ||
      process.env.SMTP_FROM ||
      process.env.SMTP_USER ||
      "";
    if (adminEmail) {
      try {
        await sendBusinessApprovalRequestEmail(
          adminEmail,
          {
            businessId: newBusiness.id,
            businessName: name,
            categoryName,
            submittedBy:
              (typeof username === "string" && username.trim()) ||
              req.user?.email ||
              "GeoAdmin User",
            description,
            address,
            cityName,
            countryCode,
            phone,
            email,
          },
          pdfPath,
        );
      } catch (mailErr) {
        console.error("[SUBMIT] Email notification failed:", mailErr);
      }
    }

    // 5. Audit log
    try {
      await db.insert(auditLogs).values({
        userId: actorId,
        action: "BUSINESS_SUBMITTED_FOR_APPROVAL",
        entityType: "business",
        entityId: String(newBusiness.id),
        changes: {
          name,
          categoryId,
          countryCode,
          cityName,
          username:
            (typeof username === "string" && username.trim()) || req.user?.email,
        },
        ipAddress: String(
          req.headers["x-forwarded-for"] || req.ip || "unknown",
        ),
        },
      );
    } catch {
      /* audit is best-effort */
    }

    res.status(201).json({
      success: true,
      data: newBusiness,
      message:
        "Business submitted for approval. Your registration is now pending and will be reviewed within 24 hours. You will receive an email notification once a decision has been made.",
    });
  } catch (error) {
    console.error("Error submitting business:", error);
    res.status(500).json({
      success: false,
      error: "Failed to submit business for approval",
      details: (error as Error).message,
    });
  }
});

/**
 * APPROVE a pending business (SupUser / SuperUser)
 */
router.put(
  "/api/businesses/:id/approve",
  requireAuth(["admin"]),
  async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { notes } = req.body; // actor is derived from auth
      const actorId = Number(req.user?.id);
      if (!Number.isFinite(actorId) || actorId <= 0) {
        return res.status(401).json({
          success: false,
          error: "Authenticated user required",
        });
      }

      // The team's review is the verification: the same service as the v1
      // verify action sets every flag the public directory requires. Any row
      // can be approved, whatever its approval_status.
      const note = cleanNote(notes);
      if (!note) {
        return res.status(400).json({
          success: false,
          error:
            "An evidence note (what record was checked) is required to approve a business",
        });
      }
      const result = await approveBusiness({
        id,
        actorId,
        note,
        ipAddress: String(req.headers["x-forwarded-for"] || req.ip || "unknown"),
      });

      if (!result) {
        return res.status(404).json({
          success: false,
          error: "Business not found",
        });
      }

      const biz = result.business;

      // Notify the submitter via email
      if (biz.submitted_by) {
        try {
          const userResult = await pool.query(
            "SELECT username, email FROM users WHERE id = $1",
            [biz.submitted_by],
          );
          const submitter = userResult.rows[0];
          if (submitter?.email) {
            await sendBusinessApprovedEmail(
              submitter.email,
              submitter.username,
              biz.name,
              note,
            );
          }
        } catch {
          /* best-effort */
        }
      }

      res.json({
        success: true,
        data: biz,
        message: `Business "${biz.name}" has been approved.`,
      });
    } catch (error) {
      console.error("Error approving business:", error);
      res.status(500).json({
        success: false,
        error: "Failed to approve business",
        details: (error as Error).message,
      });
    }
  },
);

/**
 * REJECT a pending business (SupUser / SuperUser)
 */
router.put(
  "/api/businesses/:id/reject",
  requireAuth(["admin"]),
  async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { reason } = req.body;
      const actorId = Number(req.user?.id);
      if (!Number.isFinite(actorId) || actorId <= 0) {
        return res.status(401).json({
          success: false,
          error: "Authenticated user required",
        });
      }

      const result = await pool.query(
        `UPDATE businesses
         SET approval_status = 'rejected',
             is_active = false,
             approved_by = $1,
             approval_notes = $2,
             updated_at = NOW()
         WHERE id = $3 AND approval_status = 'pending'
         RETURNING *`,
        [actorId, reason || null, id],
      );

      if (result.rows.length === 0) {
        return res.status(404).json({
          success: false,
          error: "Business not found or not in pending state",
        });
      }

      const biz = result.rows[0];

      // Notify the submitter via email
      if (biz.submitted_by) {
        try {
          const userResult = await pool.query(
            "SELECT username, email FROM users WHERE id = $1",
            [biz.submitted_by],
          );
          const submitter = userResult.rows[0];
          if (submitter?.email) {
            await sendBusinessRejectedEmail(
              submitter.email,
              submitter.username,
              biz.name,
              reason,
            );
          }
        } catch {
          /* best-effort */
        }
      }

      // Audit log
      try {
        await db.insert(auditLogs).values({
          userId: actorId,
          action: "BUSINESS_REJECTED",
          entityType: "business",
          entityId: String(id),
          changes: { reason, businessName: biz.name },
          ipAddress: String(
            req.headers["x-forwarded-for"] || req.ip || "unknown",
          ),
        });
      } catch {
        /* best-effort */
      }

      res.json({
        success: true,
        data: biz,
        message: `Business "${biz.name}" has been rejected.`,
      });
    } catch (error) {
      console.error("Error rejecting business:", error);
      res.status(500).json({
        success: false,
        error: "Failed to reject business",
        details: (error as Error).message,
      });
    }
  },
);

/**
 * DOWNLOAD business registration PDF
 * Rendered from the database on request: the host's disk is wiped on every
 * deploy, so a stored file cannot be relied on, and the document always shows
 * the current approval status.
 */
router.get(
  "/api/businesses/:id/pdf",
  requireAuth(),
  async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!(await requireBusinessOwnerOrStaff(req, res, id))) return;
    const result = await pool.query(
      `SELECT b.id, b.name, b.description, b.address, b.phone, b.email,
              b.website, b.country_code, b.city_name, b.approval_status,
              b.created_at,
              bc.name AS category_name,
              COALESCE(sub.username, own.username, own.email) AS submitted_by_name,
              appr.username AS approved_by_name
         FROM businesses b
         LEFT JOIN business_categories bc ON b.category_id = bc.id
         LEFT JOIN users own ON b.owner_id = own.id
         LEFT JOIN users sub ON b.submitted_by = sub.id
         LEFT JOIN users appr ON b.approved_by = appr.id
        WHERE b.id = $1`,
      [id],
    );

    const business = result.rows[0];
    if (!business) {
      return res.status(404).json({
        success: false,
        error: "Business not found",
      });
    }

    const pdf = await renderBusinessPDF({
      id: business.id,
      name: business.name,
      categoryName: business.category_name || undefined,
      description: business.description || undefined,
      address: business.address || undefined,
      cityName: business.city_name || undefined,
      countryCode: business.country_code || undefined,
      phone: business.phone || undefined,
      email: business.email || undefined,
      website: business.website || undefined,
      submittedBy: business.submitted_by_name || undefined,
      submittedAt: business.created_at
        ? new Date(business.created_at).toISOString()
        : undefined,
      approvalStatus: business.approval_status || undefined,
      approvedBy: business.approved_by_name || undefined,
    });

    res.set("Cache-Control", "private, no-store");
    // attachment() encodes the business name, so no name can break the header.
    res.attachment(`business-registration-${business.name}.pdf`);
    res.send(pdf);
  } catch (error) {
    console.error("Error downloading PDF:", error);
    res.status(500).json({
      success: false,
      error: "Failed to download PDF",
    });
  }
  },
);

// ============================================================================
// BUSINESS ADMIN MESSAGES (Teams-style conversation thread)
// ============================================================================

/**
 * GET messages for a business (conversation thread)
 */
router.get(
  "/api/businesses/:id/messages",
  requireAuth(),
  async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      if (!(await requireBusinessOwnerOrStaff(req, res, id))) return;
      const result = await pool.query(
        `SELECT * FROM business_messages
         WHERE business_id = $1
         ORDER BY created_at ASC`,
        [id],
      );
      res.json({ success: true, data: result.rows });
    } catch (error) {
      console.error("Error fetching business messages:", error);
      res
        .status(500)
        .json({ success: false, error: "Failed to fetch messages" });
    }
  },
);

/**
 * POST a new message to a business thread
 */
router.post(
  "/api/businesses/:id/messages",
  requireAuth(),
  async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { message, messageType } = req.body;
      if (!(await requireBusinessOwnerOrStaff(req, res, id))) return;

      if (typeof message !== "string" || !message.trim()) {
        return res.status(400).json({
          success: false,
          error: "Message is required",
        });
      }

      const result = await pool.query(
        `INSERT INTO business_messages
           (business_id, sender_id, sender_name, sender_role, message, message_type, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, NOW())
         RETURNING *`,
        [
          id,
          req.user!.userId,
          req.user!.email,
          req.user!.role,
          message.trim(),
          messageType || "text",
        ],
      );

      res.json({ success: true, data: result.rows[0] });
    } catch (error) {
      console.error("Error posting business message:", error);
      res.status(500).json({ success: false, error: "Failed to post message" });
    }
  },
);

/**
 * GET full business dossier (all fields + owner info + category)
 */
router.get(
  "/api/businesses/:id/dossier",
  requireAuth(),
  async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      if (!(await requireBusinessOwnerOrStaff(req, res, id))) return;
      const result = await pool.query(
        `SELECT b.*,
            bc.name as category_name,
            u.username as owner_username,
            u.email as owner_email,
            u.role as owner_role,
            sub.username as submitted_by_username,
            appr.username as approved_by_username
         FROM businesses b
         LEFT JOIN business_categories bc ON b.category_id = bc.id
         LEFT JOIN users u ON b.owner_id = u.id
         LEFT JOIN users sub ON b.submitted_by = sub.id
         LEFT JOIN users appr ON b.approved_by = appr.id
         WHERE b.id = $1`,
        [id],
      );

      if (result.rows.length === 0) {
        return res
          .status(404)
          .json({ success: false, error: "Business not found" });
      }

      res.json({ success: true, data: result.rows[0] });
    } catch (error) {
      console.error("Error fetching business dossier:", error);
      res
        .status(500)
        .json({ success: false, error: "Failed to fetch dossier" });
    }
  },
);

export default router;

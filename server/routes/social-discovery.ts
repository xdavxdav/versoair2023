// Read-only discovery for the social feed: trends, a local activity stream
// and neighbourhood lookups, all filtered by location. Mounted at
// /api/social-discovery and public (GET only) like the feed itself.

import { Router, Request, Response } from "express";
import { pool } from "../db";
import { getInternalSocialProfileIds } from "./social-api";
import {
  LocationScope,
  parseLocationScope,
  scopeLevel,
  widenScope,
} from "../utils/social-location";

const router = Router();

const TREND_WINDOW_DAYS = 7;
const TREND_LIMIT = 8;
const ACTIVITY_LIMIT = 12;

function postScopeClause(scope: LocationScope, values: unknown[]): string {
  if (scope.neighbourhoodId) {
    values.push(scope.neighbourhoodId);
    return `AND sp.neighbourhood_id = $${values.length}`;
  }
  if (scope.cityId) {
    values.push(scope.cityId);
    return `AND sp.city_id = $${values.length}`;
  }
  if (scope.countryCode) {
    values.push(scope.countryCode);
    return `AND sp.country_code = $${values.length}`;
  }
  return "";
}

async function loadTrends(scope: LocationScope, excludedAuthors: number[]) {
  const values: unknown[] = [TREND_WINDOW_DAYS, excludedAuthors];
  const scopeClause = postScopeClause(scope, values);
  // Explicit tags and #hashtags typed in the content count once per post.
  const { rows } = await pool.query(
    `WITH recent AS (
       SELECT sp.id, sp.tags, sp.content
         FROM social_posts sp
         JOIN social_users su ON su.id = sp.author_id AND su.privacy_level = 'public'
        WHERE sp.deleted_at IS NULL
          AND sp.created_at > NOW() - make_interval(days => $1::int)
          AND NOT (sp.author_id = ANY($2::int[]))
          ${scopeClause}
     ),
     tagged AS (
       SELECT r.id, lower(ltrim(t, '#')) AS tag
         FROM recent r, unnest(COALESCE(r.tags, ARRAY[]::text[])) AS t
       UNION
       SELECT r.id, lower(m[1]) AS tag
         FROM recent r, regexp_matches(r.content, '#([A-Za-z0-9_]{2,40})', 'g') AS m
     )
     SELECT tag, COUNT(DISTINCT id)::int AS posts
       FROM tagged
      WHERE tag <> ''
      GROUP BY tag
      ORDER BY posts DESC, tag
      LIMIT ${TREND_LIMIT}`,
    values,
  );
  return rows.map((r: any) => ({ tag: r.tag as string, posts: r.posts as number }));
}

// GET /api/social-discovery/trends?countryCode=&cityId=&neighbourhoodId=
// When the chosen place has no trends yet the next wider place is used, and
// `scope` says which level the returned trends really come from.
router.get("/trends", async (req: Request, res: Response) => {
  try {
    const requested = parseLocationScope(req.query);
    const excludedAuthors = await getInternalSocialProfileIds();

    let scope: LocationScope = requested;
    let trends = await loadTrends(scope, excludedAuthors);
    while (trends.length === 0 && scopeLevel(scope) !== "global") {
      scope = widenScope(scope);
      trends = await loadTrends(scope, excludedAuthors);
    }

    res.json({
      success: true,
      scope: scopeLevel(scope),
      requestedScope: scopeLevel(requested),
      data: trends,
    });
  } catch (error) {
    console.error("[SOCIAL-DISCOVERY] trends failed:", error);
    res.status(500).json({ success: false, error: "Failed to load trends" });
  }
});

interface ActivityItem {
  type: "business" | "event" | "artist";
  id: number;
  title: string;
  subtitle: string | null;
  href: string;
  at: string;
}

// A source that fails (for example a column not migrated yet) is skipped so
// the rest of the stream still loads.
async function safely(label: string, load: () => Promise<ActivityItem[]>) {
  try {
    return await load();
  } catch (error) {
    console.warn(`[SOCIAL-DISCOVERY] activity source "${label}" skipped:`, error);
    return [];
  }
}

// GET /api/social-discovery/activity?countryCode=&cityId=
// New verified businesses, upcoming events and new artists for the place.
router.get("/activity", async (req: Request, res: Response) => {
  try {
    const scope = parseLocationScope(req.query);

    let cityName: string | null = null;
    if (scope.cityId) {
      const { rows } = await pool.query(`SELECT name FROM cities WHERE id = $1`, [
        scope.cityId,
      ]);
      cityName = rows[0]?.name ?? null;
    }

    const businesses = safely("businesses", async () => {
      const values: unknown[] = [];
      let where = "";
      if (scope.cityId) {
        values.push(scope.cityId);
        where = `AND b.city_id = $${values.length}`;
      } else if (scope.countryCode) {
        values.push(scope.countryCode);
        where = `AND b.country_code = $${values.length}`;
      }
      const { rows } = await pool.query(
        `SELECT b.id, b.name, b.city_name, b.created_at
           FROM businesses b
          WHERE COALESCE(b.is_active, TRUE)
            AND b.verification_status = 'verified'
            ${where}
          ORDER BY b.created_at DESC NULLS LAST
          LIMIT 5`,
        values,
      );
      return rows.map((r: any) => ({
        type: "business" as const,
        id: r.id,
        title: r.name,
        subtitle: r.city_name ? `New business in ${r.city_name}` : "New business",
        href: `/business/${r.id}`,
        at: new Date(r.created_at ?? Date.now()).toISOString(),
      }));
    });

    // Events only store the city name, and nothing narrower than a city.
    const events = safely("events", async () => {
      if (scope.cityId && !cityName) return [];
      if (!scope.cityId && scope.countryCode) return [];
      const values: unknown[] = [];
      let where = "";
      if (cityName) {
        values.push(cityName);
        where = `AND lower(e.city) = lower($${values.length})`;
      }
      const { rows } = await pool.query(
        `SELECT e.id, e.title, e.slug, e.city, e.starts_at
           FROM events e
          WHERE e.status = 'PUBLISHED'
            AND COALESCE(e.ends_at, e.starts_at + INTERVAL '6 hours') >= NOW()
            ${where}
          ORDER BY e.starts_at ASC
          LIMIT 5`,
        values,
      );
      return rows.map((r: any) => ({
        type: "event" as const,
        id: r.id,
        title: r.title,
        subtitle: `Upcoming${r.city ? ` · ${r.city}` : ""}`,
        href: `/events/${r.slug}`,
        at: new Date(r.starts_at).toISOString(),
      }));
    });

    const artists = safely("artists", async () => {
      const values: unknown[] = [];
      let where = "";
      if (scope.cityId) {
        values.push(scope.cityId);
        where = `AND ma.city_id = $${values.length}`;
      } else if (scope.countryCode) {
        values.push(scope.countryCode);
        where = `AND ma.country_code = $${values.length}`;
      }
      const { rows } = await pool.query(
        `SELECT ma.id, ma.name, ma.genre, ma.created_at
           FROM music_artists ma
          WHERE TRUE ${where}
          ORDER BY ma.created_at DESC NULLS LAST
          LIMIT 5`,
        values,
      );
      return rows.map((r: any) => ({
        type: "artist" as const,
        id: r.id,
        title: r.name,
        subtitle: r.genre ? `New artist · ${r.genre}` : "New artist",
        href: "/artistes",
        at: new Date(r.created_at ?? Date.now()).toISOString(),
      }));
    });

    const items = (await Promise.all([businesses, events, artists]))
      .flat()
      .sort((a, b) => (a.at < b.at ? 1 : -1))
      .slice(0, ACTIVITY_LIMIT);

    res.json({ success: true, scope: scopeLevel(scope), data: items });
  } catch (error) {
    console.error("[SOCIAL-DISCOVERY] activity failed:", error);
    res.status(500).json({ success: false, error: "Failed to load activity" });
  }
});

// GET /api/social-discovery/neighbourhoods?cityId=
router.get("/neighbourhoods", async (req: Request, res: Response) => {
  try {
    const { cityId } = parseLocationScope(req.query);
    if (!cityId) return res.json([]);
    const { rows } = await pool.query(
      `SELECT id, name, slug FROM neighbourhoods WHERE city_id = $1 ORDER BY name`,
      [cityId],
    );
    res.json(rows);
  } catch (error) {
    console.error("[SOCIAL-DISCOVERY] neighbourhoods failed:", error);
    res.status(500).json({ success: false, error: "Failed to load neighbourhoods" });
  }
});

export default router;

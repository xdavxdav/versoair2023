// Location helpers for the social feed: parse query scopes and resolve a
// post location (country / city / neighbourhood) from user-supplied ids.

export interface LocationScope {
  countryCode?: string;
  cityId?: number;
  neighbourhoodId?: number;
}

export interface ResolvedLocation {
  countryCode: string | null;
  cityId: number | null;
  neighbourhoodId: number | null;
}

export type ScopeLevel = "neighbourhood" | "city" | "country" | "global";

type Query = (
  text: string,
  values?: unknown[],
) => Promise<{ rows: any[] }>;

function positiveInt(value: unknown): number | undefined {
  const n = Number(Array.isArray(value) ? value[0] : value);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

function countryCode(value: unknown): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === "string" && /^[A-Za-z]{2}$/.test(raw.trim())
    ? raw.trim().toUpperCase()
    : undefined;
}

export function parseLocationScope(input: Record<string, unknown>): LocationScope {
  const scope: LocationScope = {};
  const code = countryCode(input.countryCode);
  const cityId = positiveInt(input.cityId);
  const neighbourhoodId = positiveInt(input.neighbourhoodId);
  if (code) scope.countryCode = code;
  if (cityId) scope.cityId = cityId;
  if (neighbourhoodId) scope.neighbourhoodId = neighbourhoodId;
  return scope;
}

export function scopeLevel(scope: LocationScope): ScopeLevel {
  if (scope.neighbourhoodId) return "neighbourhood";
  if (scope.cityId) return "city";
  if (scope.countryCode) return "country";
  return "global";
}

/** The scope one level wider than the given one; used to fall back when a place is quiet. */
export function widenScope(scope: LocationScope): LocationScope {
  const level = scopeLevel(scope);
  if (level === "neighbourhood") {
    const { neighbourhoodId: _n, ...rest } = scope;
    return rest;
  }
  if (level === "city") {
    const { cityId: _c, neighbourhoodId: _n, ...rest } = scope;
    return rest;
  }
  return {};
}

/**
 * Turn user-supplied ids into a consistent location. The most specific id
 * wins and the wider levels are derived from it, so a post can never carry a
 * neighbourhood that belongs to a different city. Unknown ids yield null.
 */
export async function resolveLocation(
  query: Query,
  input: Record<string, unknown> | null | undefined,
): Promise<ResolvedLocation | null> {
  if (!input) return null;
  const scope = parseLocationScope(input);

  if (scope.neighbourhoodId) {
    const { rows } = await query(
      `SELECT n.id AS neighbourhood_id, c.id AS city_id, co.code AS country_code
         FROM neighbourhoods n
         JOIN cities c ON c.id = n.city_id
         LEFT JOIN countries co ON co.id = c.country_id
        WHERE n.id = $1`,
      [scope.neighbourhoodId],
    );
    const row = rows[0];
    return row
      ? {
          neighbourhoodId: row.neighbourhood_id,
          cityId: row.city_id,
          countryCode: row.country_code ?? scope.countryCode ?? null,
        }
      : null;
  }

  if (scope.cityId) {
    const { rows } = await query(
      `SELECT c.id AS city_id, co.code AS country_code
         FROM cities c
         LEFT JOIN countries co ON co.id = c.country_id
        WHERE c.id = $1`,
      [scope.cityId],
    );
    const row = rows[0];
    return row
      ? {
          neighbourhoodId: null,
          cityId: row.city_id,
          countryCode: row.country_code ?? scope.countryCode ?? null,
        }
      : null;
  }

  if (scope.countryCode) {
    return {
      neighbourhoodId: null,
      cityId: null,
      countryCode: scope.countryCode,
    };
  }
  return null;
}

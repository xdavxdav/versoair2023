// The place the feed is "set to": remembered on this device, used to filter
// the feed, trends and activity, and to tag new posts.

import { useCallback, useMemo, useState } from "react";

export type FeedScope = "global" | "country" | "city" | "neighbourhood";

export interface FeedLocation {
  countryCode?: string;
  countryName?: string;
  countryId?: number;
  cityId?: number;
  cityName?: string;
  neighbourhoodId?: number;
  neighbourhoodName?: string;
}

export interface LocationFilter {
  countryCode?: string;
  cityId?: number;
  neighbourhoodId?: number;
}

const STORAGE_KEY = "feed_location_v1";

interface Stored {
  location: FeedLocation;
  scope: FeedScope;
}

function readStored(): Stored {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (parsed && typeof parsed === "object") {
      return {
        location: parsed.location ?? {},
        scope: ["global", "country", "city", "neighbourhood"].includes(parsed.scope)
          ? parsed.scope
          : "global",
      };
    }
  } catch {
    // Corrupt or unavailable storage falls back to the global feed.
  }
  return { location: {}, scope: "global" };
}

// The wider places are always included so the server can match any level.
export function locationFilter(
  location: FeedLocation,
  scope: FeedScope,
): LocationFilter {
  if (scope === "global") return {};
  const filter: LocationFilter = {};
  if (location.countryCode) filter.countryCode = location.countryCode;
  if (scope === "country") return filter;
  if (location.cityId) filter.cityId = location.cityId;
  if (scope === "city") return filter;
  if (location.neighbourhoodId) filter.neighbourhoodId = location.neighbourhoodId;
  return filter;
}

export function deepestScope(location: FeedLocation): FeedScope {
  if (location.neighbourhoodId) return "neighbourhood";
  if (location.cityId) return "city";
  if (location.countryCode) return "country";
  return "global";
}

export function scopeLabel(location: FeedLocation, scope: FeedScope): string {
  if (scope === "neighbourhood" && location.neighbourhoodName)
    return location.neighbourhoodName;
  if (scope !== "global" && scope !== "country" && location.cityName)
    return location.cityName;
  if (scope !== "global" && location.countryName) return location.countryName;
  return "the world";
}

export function useFeedLocation() {
  const [state, setState] = useState<Stored>(readStored);

  const update = useCallback((next: Stored) => {
    setState(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Not persisted; still applies for this visit.
    }
  }, []);

  const setLocation = useCallback(
    (location: FeedLocation, scope?: FeedScope) =>
      update({ location, scope: scope ?? deepestScope(location) }),
    [update],
  );
  const setScope = useCallback(
    (scope: FeedScope) => update({ location: state.location, scope }),
    [update, state.location],
  );

  const filter = useMemo(
    () => locationFilter(state.location, state.scope),
    [state.location, state.scope],
  );
  const postLocation = useMemo(
    () => locationFilter(state.location, deepestScope(state.location)),
    [state.location],
  );

  return {
    location: state.location,
    scope: state.scope,
    setLocation,
    setScope,
    filter,
    postLocation,
    label: scopeLabel(state.location, state.scope),
  };
}

export function locationQueryString(filter: LocationFilter): string {
  const params = new URLSearchParams();
  if (filter.countryCode) params.set("countryCode", filter.countryCode);
  if (filter.cityId) params.set("cityId", String(filter.cityId));
  if (filter.neighbourhoodId)
    params.set("neighbourhoodId", String(filter.neighbourhoodId));
  return params.toString();
}

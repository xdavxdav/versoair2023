import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Globe2, MapPin, ChevronDown } from "lucide-react";
import {
  deepestScope,
  type FeedLocation,
  type FeedScope,
} from "@/hooks/use-feed-location";

interface Props {
  location: FeedLocation;
  scope: FeedScope;
  onLocationChange: (location: FeedLocation, scope?: FeedScope) => void;
  onScopeChange: (scope: FeedScope) => void;
}

interface Country {
  id: string;
  name: string;
  code: string;
}
interface City {
  id: number;
  name: string;
}
interface Neighbourhood {
  id: number;
  name: string;
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Request failed: ${url}`);
  return response.json();
}

const selectClass =
  "w-full rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-800 dark:text-slate-100 min-h-[44px]";

export default function FeedLocationBar({
  location,
  scope,
  onLocationChange,
  onScopeChange,
}: Props) {
  const [open, setOpen] = useState(false);

  const { data: countries = [] } = useQuery({
    queryKey: ["feed-geo", "countries"],
    queryFn: () => getJson<Country[]>("/api/countries"),
    staleTime: 60 * 60 * 1000,
    enabled: open,
  });
  const { data: cities = [] } = useQuery({
    queryKey: ["feed-geo", "cities", location.countryId],
    queryFn: () => getJson<City[]>(`/api/cities?countryId=${location.countryId}`),
    staleTime: 60 * 60 * 1000,
    enabled: open && Boolean(location.countryId),
  });
  const { data: neighbourhoods = [] } = useQuery({
    queryKey: ["feed-geo", "neighbourhoods", location.cityId],
    queryFn: () =>
      getJson<Neighbourhood[]>(
        `/api/social-discovery/neighbourhoods?cityId=${location.cityId}`,
      ),
    staleTime: 60 * 60 * 1000,
    enabled: open && Boolean(location.cityId),
  });

  const chips: Array<{ scope: FeedScope; label: string }> = [
    { scope: "global", label: "Global" },
  ];
  if (location.countryName) chips.push({ scope: "country", label: location.countryName });
  if (location.cityName) chips.push({ scope: "city", label: location.cityName });
  if (location.neighbourhoodName)
    chips.push({ scope: "neighbourhood", label: location.neighbourhoodName });

  return (
    <section
      aria-label="Feed location"
      className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-3"
    >
      <div className="flex items-center gap-2">
        <div className="flex flex-1 gap-2 overflow-x-auto pb-1">
          {chips.map((chip) => (
            <button
              key={chip.scope}
              type="button"
              onClick={() => onScopeChange(chip.scope)}
              className={`shrink-0 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                scope === chip.scope
                  ? "border-cyan-700 bg-cyan-700 text-white"
                  : "border-stone-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-800"
              }`}
            >
              {chip.scope === "global" ? (
                <Globe2 className="h-3.5 w-3.5" />
              ) : (
                <MapPin className="h-3.5 w-3.5" />
              )}
              {chip.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="shrink-0 inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-50 dark:hover:bg-cyan-950/50"
        >
          {location.countryCode ? "Change place" : "Set my place"}
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
      </div>

      {open && (
        <div className="grid gap-2 sm:grid-cols-3">
          <select
            aria-label="Country"
            className={selectClass}
            value={location.countryId ?? ""}
            onChange={(e) => {
              const country = countries.find((c) => String(c.id) === e.target.value);
              onLocationChange(
                country
                  ? {
                      countryId: Number(country.id),
                      countryCode: country.code,
                      countryName: country.name,
                    }
                  : {},
              );
            }}
          >
            <option value="">Country</option>
            {countries.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            aria-label="City"
            className={selectClass}
            disabled={!location.countryId}
            value={location.cityId ?? ""}
            onChange={(e) => {
              const city = cities.find((c) => String(c.id) === e.target.value);
              onLocationChange({
                countryId: location.countryId,
                countryCode: location.countryCode,
                countryName: location.countryName,
                ...(city ? { cityId: Number(city.id), cityName: city.name } : {}),
              });
            }}
          >
            <option value="">City</option>
            {cities.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Neighbourhood"
            className={selectClass}
            disabled={!location.cityId || neighbourhoods.length === 0}
            value={location.neighbourhoodId ?? ""}
            onChange={(e) => {
              const hood = neighbourhoods.find((n) => String(n.id) === e.target.value);
              const next: FeedLocation = {
                ...location,
                neighbourhoodId: hood ? hood.id : undefined,
                neighbourhoodName: hood ? hood.name : undefined,
              };
              onLocationChange(next, deepestScope(next));
            }}
          >
            <option value="">Neighbourhood</option>
            {neighbourhoods.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </select>
        </div>
      )}
    </section>
  );
}

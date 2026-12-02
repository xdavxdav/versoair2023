import React, { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { MapPin } from "lucide-react";

interface CountryRow {
  id: string;
  name: string;
  code: string;
}

interface CityRow {
  id: number;
  name: string;
  countryId: number;
}

interface NeighbourhoodRow {
  id: number;
  name: string;
  slug: string;
}

interface CityFilterProps {
  countryCode: string;
  cityId: string;
  onCityChange: (cityId: string, cityName: string) => void;
  neighbourhood?: string;
  onNeighbourhoodChange?: (name: string) => void;
  showNeighbourhood?: boolean;
  allCitiesLabel?: string;
  allNeighbourhoodsLabel?: string;
  className?: string;
  selectClassName?: string;
}

export function CityFilter({
  countryCode,
  cityId,
  onCityChange,
  neighbourhood = "",
  onNeighbourhoodChange,
  showNeighbourhood = true,
  allCitiesLabel = "All cities",
  allNeighbourhoodsLabel = "All areas",
  className = "",
  selectClassName = "h-12 rounded-xl border border-slate-200 bg-gray-50 px-3 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-500",
}: CityFilterProps) {
  const normalizedCode = (countryCode || "CA").trim().toUpperCase();

  const { data: countries = [] } = useQuery<CountryRow[]>({
    queryKey: ["city-filter-countries"],
    queryFn: async () => {
      const res = await fetch("/api/countries");
      if (!res.ok) return [];
      return res.json();
    },
    staleTime: 10 * 60 * 1000,
  });

  const countryId = useMemo(() => {
    const match = countries.find(
      (c) => String(c.code || "").trim().toUpperCase() === normalizedCode,
    );
    return match?.id || "";
  }, [countries, normalizedCode]);

  const { data: cities = [] } = useQuery<CityRow[]>({
    queryKey: ["city-filter-cities", countryId],
    enabled: Boolean(countryId),
    queryFn: async () => {
      const res = await fetch(
        `/api/cities?countryId=${encodeURIComponent(countryId)}`,
      );
      if (!res.ok) return [];
      return res.json();
    },
    staleTime: 5 * 60 * 1000,
  });

  const { data: neighbourhoods = [] } = useQuery<NeighbourhoodRow[]>({
    queryKey: ["city-filter-neighbourhoods", cityId],
    enabled: Boolean(showNeighbourhood && cityId),
    queryFn: async () => {
      const res = await fetch(
        `/api/social-discovery/neighbourhoods?cityId=${encodeURIComponent(cityId)}`,
      );
      if (!res.ok) return [];
      return res.json();
    },
    staleTime: 5 * 60 * 1000,
  });

  return (
    <div className={`flex flex-col sm:flex-row gap-2 ${className}`}>
      <div className="relative flex-1 min-w-[150px]">
        <MapPin className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
        <select
          aria-label="Filter by city"
          value={cityId}
          onChange={(e) => {
            const nextId = e.target.value;
            const found = cities.find((c) => String(c.id) === nextId);
            onCityChange(nextId, found?.name || "");
            if (onNeighbourhoodChange) onNeighbourhoodChange("");
          }}
          className={`w-full pl-9 pr-3 ${selectClassName}`}
        >
          <option value="">{allCitiesLabel}</option>
          {cities.map((c) => (
            <option key={c.id} value={String(c.id)}>
              {c.name}
            </option>
          ))}
        </select>
      </div>

      {showNeighbourhood && cityId && neighbourhoods.length > 0 && onNeighbourhoodChange && (
        <select
          aria-label="Filter by neighbourhood"
          value={neighbourhood}
          onChange={(e) => onNeighbourhoodChange(e.target.value)}
          className={`min-w-[150px] ${selectClassName}`}
        >
          <option value="">{allNeighbourhoodsLabel}</option>
          {neighbourhoods.map((n) => (
            <option key={n.id} value={n.name}>
              {n.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

export default CityFilter;

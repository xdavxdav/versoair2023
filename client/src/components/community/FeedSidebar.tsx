import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Building2, CalendarDays, Music2 } from "lucide-react";
import {
  locationQueryString,
  type LocationFilter,
} from "@/hooks/use-feed-location";

interface TrendsResponse {
  scope: "neighbourhood" | "city" | "country" | "global";
  requestedScope: "neighbourhood" | "city" | "country" | "global";
  data: Array<{ tag: string; posts: number }>;
}

interface ActivityItem {
  type: "business" | "event" | "artist";
  id: number;
  title: string;
  subtitle: string | null;
  href: string;
  at: string;
}

const hasArea = (filter: LocationFilter) =>
  Boolean(filter.countryCode || filter.cityId || filter.neighbourhoodId);

function ChooseArea({ title }: { title: string }) {
  return (
    <div className={cardClass}>
      <h3 className="mb-1 text-lg font-semibold text-slate-800 dark:text-slate-100">
        {title}
      </h3>
      <p className="py-2 text-sm text-slate-600 dark:text-slate-400">
        Choose your area in the location selector above the feed to see what is
        trending and happening there.
      </p>
    </div>
  );
}

const cardClass =
  "rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/90 p-4 shadow-sm backdrop-blur-sm transition-colors";

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Request failed: ${url}`);
  return response.json();
}

export function FeedTrends({
  filter,
  label,
  onSelectTag,
}: {
  filter: LocationFilter;
  label: string;
  onSelectTag: (tag: string) => void;
}) {
  const query = locationQueryString(filter);
  const { data, isLoading } = useQuery({
    queryKey: ["feed-trends", query],
    queryFn: () => getJson<TrendsResponse>(`/api/social-discovery/trends?${query}`),
    staleTime: 60 * 1000,
    enabled: hasArea(filter),
  });

  if (!hasArea(filter)) return <ChooseArea title="Trends near you" />;

  const widened = data && data.scope !== data.requestedScope;
  const trends = widened ? [] : (data?.data ?? []);

  return (
    <div className={cardClass}>
      <h3 className="mb-1 text-lg font-semibold text-slate-800 dark:text-slate-100">
        Trends in {label}
      </h3>
      {isLoading ? (
        <p className="py-2 text-sm text-slate-600 dark:text-slate-400">Loading…</p>
      ) : trends.length === 0 ? (
        <p className="py-2 text-sm text-slate-600 dark:text-slate-400">
          No trends yet. Start one with a #hashtag in your next post.
        </p>
      ) : (
        <div className="space-y-1">
          {trends.map((trend, idx) => (
            <button
              key={trend.tag}
              type="button"
              onClick={() => onSelectTag(`#${trend.tag}`)}
              className="w-full rounded-lg p-2 text-left transition-colors hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <div className="text-[11px] text-slate-600 dark:text-slate-400">
                {idx + 1} · Trending
              </div>
              <div className="flex items-center justify-between">
                <span className="font-medium text-cyan-700 dark:text-cyan-400">
                  #{trend.tag}
                </span>
                <span className="text-xs text-slate-700 dark:text-slate-400">
                  {trend.posts} {trend.posts === 1 ? "post" : "posts"}
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const ACTIVITY_ICONS = {
  business: Building2,
  event: CalendarDays,
  artist: Music2,
} as const;

export function FeedActivity({
  filter,
  label,
}: {
  filter: LocationFilter;
  label: string;
}) {
  const query = locationQueryString(filter);
  const { data, isLoading } = useQuery({
    queryKey: ["feed-activity", query],
    queryFn: () =>
      getJson<{ data: ActivityItem[] }>(`/api/social-discovery/activity?${query}`),
    staleTime: 60 * 1000,
    enabled: hasArea(filter),
  });

  if (!hasArea(filter)) return <ChooseArea title="Happening near you" />;

  const items = data?.data ?? [];

  return (
    <div className={cardClass}>
      <h3 className="mb-3 text-lg font-semibold text-slate-800 dark:text-slate-100">
        Happening in {label}
      </h3>
      {isLoading ? (
        <p className="py-2 text-sm text-slate-600 dark:text-slate-400">Loading…</p>
      ) : items.length === 0 ? (
        <p className="py-2 text-sm text-slate-600 dark:text-slate-400">
          Nothing new here yet.
        </p>
      ) : (
        <ul className="space-y-1">
          {items.map((item) => {
            const Icon = ACTIVITY_ICONS[item.type];
            return (
              <li key={`${item.type}-${item.id}`}>
                <Link
                  href={item.href}
                  className="flex items-start gap-3 rounded-lg p-2 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-slate-800 dark:text-slate-100">
                      {item.title}
                    </span>
                    {item.subtitle && (
                      <span className="block truncate text-xs text-slate-600 dark:text-slate-400">
                        {item.subtitle}
                      </span>
                    )}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

import React, { useEffect, useState } from "react";
import { Link } from "wouter";
import { ArrowRight, Loader2, Plus, X } from "lucide-react";
import CommunityAvatar from "./CommunityAvatar";
import {
  COMMUNITY_CATEGORIES,
  joinVxppCommunity,
  listVxppCommunities,
  type VxppCommunity,
} from "@/lib/communities";

export default function CommunityStrip() {
  const [items, setItems] = useState<VxppCommunity[]>([]);
  const [memberCounts, setMemberCounts] = useState<Record<string, number>>({});
  const [postCounts, setPostCounts] = useState<Record<string, number>>({});
  const [hidden, setHidden] = useState<Set<number>>(new Set());
  const [joining, setJoining] = useState<number | null>(null);
  const [category, setCategory] = useState<string>("All");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    listVxppCommunities()
      .then((res) => {
        if (!active) return;
        const mine = new Set([...(res.myCommunityIds || []), ...(res.myPendingCommunityIds || [])]);
        setItems((res.items || []).filter((c) => !mine.has(c.id)));
        setMemberCounts(res.memberCounts || {});
        setPostCounts(res.postCounts || {});
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const join = async (id: number) => {
    setJoining(id);
    setError("");
    try {
      await joinVxppCommunity(id);
      setHidden((prev) => new Set(prev).add(id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not join. Sign in and try again.");
    } finally {
      setJoining(null);
    }
  };

  const visible = items
    .filter((c) => !hidden.has(c.id) && (category === "All" || c.category === category))
    .slice(0, 6);

  if (items.length === 0) return null;

  return (
    <section
      aria-label="Communities"
      className="rounded-2xl border border-[#E6DFD6] dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs"
    >
      <div className="flex items-center justify-between gap-2 mb-3">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Communities to discover
        </span>
        <Link
          href="/communities"
          className="inline-flex items-center gap-1 text-xs font-semibold text-[#B56535] dark:text-amber-300 hover:underline"
        >
          Browse all
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1">
        {["All", ...COMMUNITY_CATEGORIES].map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategory(cat)}
            className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              category === cat
                ? "border-[#B56535] bg-[#B56535] text-white"
                : "border-[#E6DFD6] dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-[#B56535]/60"
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {error && <p className="mb-2 text-xs text-red-600 dark:text-red-400">{error}</p>}

      {visible.length === 0 ? (
        <p className="py-2 text-sm text-slate-600 dark:text-slate-400">
          You have joined everything here.{" "}
          <Link href="/communities" className="font-semibold text-[#B56535] hover:underline">
            Start your own
          </Link>
        </p>
      ) : (
        <div className="flex gap-2.5 overflow-x-auto pb-1">
          {visible.map((community) => {
            const count = memberCounts[String(community.id)] || 0;
            const posts = postCounts[String(community.id)] || 0;
            return (
              <div
                key={community.id}
                className="relative flex w-56 shrink-0 flex-col gap-2 rounded-xl border border-[#EFE9E0] dark:border-slate-800 bg-[#FAF6F1] dark:bg-slate-800/60 p-3"
              >
                <button
                  type="button"
                  aria-label="Not interested"
                  onClick={() => setHidden((prev) => new Set(prev).add(community.id))}
                  className="absolute right-1.5 top-1.5 rounded-full p-1 text-slate-400 hover:bg-black/5 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
                <Link href={`/communities/${community.slug}`} className="flex items-center gap-2.5 pr-5">
                  <CommunityAvatar emoji={community.emoji} name={community.name} size="sm" />
                  <div className="min-w-0">
                    <p translate="no" className="notranslate truncate text-xs font-semibold text-[#1A202C] dark:text-slate-100">
                      {community.name}
                    </p>
                    <p className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      {count} {count === 1 ? "member" : "members"} · {posts} {posts === 1 ? "post" : "posts"}
                    </p>
                  </div>
                </Link>
                {community.tagline && (
                  <p className="line-clamp-2 text-[11px] text-slate-600 dark:text-slate-300">
                    {community.tagline}
                  </p>
                )}
                <button
                  type="button"
                  disabled={joining === community.id}
                  onClick={() => void join(community.id)}
                  className="inline-flex h-8 items-center justify-center gap-1 rounded-full bg-[#B56535] text-xs font-semibold text-white hover:bg-[#9C542A] disabled:opacity-60"
                >
                  {joining === community.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                  Join
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

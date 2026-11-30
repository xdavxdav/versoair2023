/**
 * PortalSelector — Shows all portals the user has access to,
 * with "Unlock" badges on locked portals linking to upgrade flows.
 *
 * Used in:
 *  - Post-login redirect (portal picker)
 *  - /profile page "My Portals" section
 */

import { useLocation } from "wouter";
import { usePortalAccess } from "@/hooks/usePortalAccess";
import { useAuthContext } from "@/contexts/AuthContext";
import {
  PORTAL_ORDER,
  UNLOCK_REASONS,
  type PortalId,
} from "@/lib/portal-access";
import {
  Globe,
  Music,
  Crown,
  MessageSquare,
  Briefcase,
  Headphones,
  Wrench,
  LayoutDashboard,
  Lock,
  ArrowRight,
  Loader2,
} from "lucide-react";

interface PortalDefinition {
  id: string;
  label: string;
  description: string;
  icon: React.ReactNode;
  href: string;
  gradient: string;
  borderColor: string;
  badge?: string;
}

const PORTAL_DEFINITIONS: PortalDefinition[] = [
  {
    id: "general",
    label: "Dashboard",
    description: "Home, directory & business search",
    icon: <Globe className="w-6 h-6" />,
    href: "/dashboard",
    gradient: "from-blue-600 to-cyan-500",
    borderColor: "border-blue-500/30",
    badge: "Free",
  },
  {
    id: "artist",
    label: "Artist Portal",
    description: "StreamRoyale, wallet & music analytics",
    icon: <Music className="w-6 h-6" />,
    href: "/artist-portal",
    gradient: "from-purple-600 to-pink-500",
    borderColor: "border-purple-500/30",
    badge: "Creator",
  },
  {
    id: "geo-admin",
    label: "GeoAdmin",
    description: "Subscriber analytics & business verification",
    icon: <Crown className="w-6 h-6" />,
    href: "/geo-admin",
    gradient: "from-amber-600 to-orange-500",
    borderColor: "border-amber-500/30",
    badge: "Premium",
  },
  {
    id: "community",
    label: "Community / Blog",
    description: "Blog posts, discussions & community feed",
    icon: <MessageSquare className="w-6 h-6" />,
    href: "/blog",
    gradient: "from-green-600 to-amber-500",
    borderColor: "border-green-500/30",
    badge: "Community",
  },
  {
    id: "streamer",
    label: "Streamer / Listener",
    description: "Music streaming, arcade & community",
    icon: <Headphones className="w-6 h-6" />,
    href: "/listener-portal",
    gradient: "from-fuchsia-600 to-purple-500",
    borderColor: "border-fuchsia-500/30",
    badge: "Free",
  },
  {
    id: "contractor",
    label: "Contractor Portal",
    description: "Projects, availability & contractor services",
    icon: <Briefcase className="w-6 h-6" />,
    href: "/services/contractors",
    gradient: "from-orange-600 to-red-500",
    borderColor: "border-orange-500/30",
    badge: "Contractor",
  },
  {
    id: "artisan",
    label: "Artisan Portal",
    description: "Manage your artisan profile and craft services",
    icon: <Wrench className="w-6 h-6" />,
    href: "/artisans-portal",
    gradient: "from-amber-600 to-teal-500",
    borderColor: "border-amber-500/30",
    badge: "Artisan",
  },
  {
    id: "careers",
    label: "Careers",
    description: "Manage job postings and hiring activity",
    icon: <Briefcase className="w-6 h-6" />,
    href: "/services/careers/dashboard",
    gradient: "from-orange-600 to-amber-500",
    borderColor: "border-orange-500/30",
    badge: "Business",
  },
];

const ADMIN_PORTAL: PortalDefinition = {
  id: "admin",
  label: "Admin HQ",
  description: "Platform management & moderation",
  icon: <LayoutDashboard className="w-6 h-6" />,
  href: "/geo-admin/dashboard",
  gradient: "from-red-600 to-rose-500",
  borderColor: "border-red-500/30",
  badge: "Admin",
};

interface PortalSelectorProps {
  /** Show heading text */
  showHeading?: boolean;
  /** Compact mode for embedding in profile page */
  compact?: boolean;
  /** CSS class for the container */
  className?: string;
}

export default function PortalSelector({
  showHeading = true,
  compact = false,
  className = "",
}: PortalSelectorProps) {
  const { user } = useAuthContext();
  const { access, canAccessAdmin, isLoading } = usePortalAccess();
  const [, setLocation] = useLocation();

  // On the profile page the selector sits on a light card, so it needs theme-aware colours.
  const ui = compact
    ? {
        title: "text-slate-900 dark:text-white",
        subtitle: "text-slate-500 dark:text-white/50",
        card: "bg-stone-50 dark:bg-white/[0.04] hover:bg-stone-100 dark:hover:bg-white/[0.08]",
        cardTitle: "text-slate-900 dark:text-white",
        cardText: "text-slate-500 dark:text-white/40",
        arrow: "text-slate-300 dark:text-white/20 group-hover:text-slate-600 dark:group-hover:text-white/60",
      }
    : {
        title: "text-white",
        subtitle: "text-white/50",
        card: "bg-white/[0.04] hover:bg-white/[0.08]",
        cardTitle: "text-white",
        cardText: "text-white/40",
        arrow: "text-white/20 group-hover:text-white/60",
      };

  if (!user) return null;

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="w-6 h-6 animate-spin text-amber-500" />
        <span className="ml-2 text-white/50 text-sm">Loading portals...</span>
      </div>
    );
  }

  // Build portal list: accessible ones first, then locked ones
  const allPortals = [...PORTAL_DEFINITIONS];
  if (canAccessAdmin) allPortals.push(ADMIN_PORTAL);

  const accessiblePortals = PORTAL_ORDER.flatMap((id) => {
    const portal = allPortals.find((item) => item.id === id);
    return portal && access[id] ? [portal] : [];
  });
  const lockedPortals = PORTAL_DEFINITIONS.filter(
    (p) => access[p.id as PortalId] !== true && p.id !== "general",
  );

  const unlockHref: Record<string, string> = {
    artist: "/apply",
    "geo-admin": "/apply",
    community: "/apply",
    streamer: "/apply",
    contractor: "/apply",
  };

  return (
    <div className={className}>
      {showHeading && (
        <div className="mb-6">
          <h2 className={`text-xl font-bold ${ui.title}`}>
            {compact ? "My Portals" : "Select a Portal"}
          </h2>
          <p className={`${ui.subtitle} text-sm mt-1`}>
            {compact
              ? "Quick access to your active portals"
              : "Choose where you'd like to go"}
          </p>
        </div>
      )}

      {/* Accessible portals */}
      <div
        className={`grid gap-4 ${compact ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"}`}
      >
        {accessiblePortals.map((portal) => (
          <button
            key={portal.id}
            onClick={() => setLocation(portal.href)}
            className={`group relative ${ui.card} backdrop-blur-sm border ${portal.borderColor} rounded-xl p-5 text-left transition-all duration-200 hover:scale-[1.02] active:scale-[0.98]`}
          >
            {/* Badge */}
            {portal.badge && (
              <span
                className={`absolute top-3 right-3 text-[10px] font-bold px-2 py-0.5 rounded-full bg-gradient-to-r ${portal.gradient} text-white`}
              >
                {portal.badge}
              </span>
            )}

            {/* Icon */}
            <div
              className={`w-10 h-10 rounded-lg bg-gradient-to-br ${portal.gradient} flex items-center justify-center text-white mb-3 shadow-lg`}
            >
              {portal.icon}
            </div>

            {/* Text */}
            <h3 className={`${ui.cardTitle} font-semibold text-sm`}>{portal.label}</h3>
            <p className={`${ui.cardText} text-xs mt-1`}>{portal.description}</p>

            {/* Arrow */}
            <ArrowRight className={`absolute bottom-4 right-4 w-4 h-4 ${ui.arrow} transition-colors`} />
          </button>
        ))}
      </div>

      {/* Locked portals */}
      {lockedPortals.length > 0 && !compact && (
        <>
          <div className="mt-8 mb-4">
            <h3 className="text-sm font-medium text-white/40">
              Available to unlock
            </h3>
          </div>
          <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
            {lockedPortals.map((portal) => (
              <button
                key={portal.id}
                onClick={() => setLocation(unlockHref[portal.id] || "/apply")}
                className="group relative bg-white/[0.02] border border-white/5 rounded-xl p-5 text-left hover:bg-white/[0.04] transition-all duration-200 opacity-60 hover:opacity-80"
              >
                {/* Lock badge */}
                <span className="absolute top-3 right-3 flex items-center gap-1 text-[10px] font-medium text-white/30 px-2 py-0.5 rounded-full border border-white/10">
                  <Lock className="w-3 h-3" />
                  Unlock
                </span>

                {/* Icon (greyed) */}
                <div className="w-10 h-10 rounded-lg bg-white/[0.06] flex items-center justify-center text-white/30 mb-3">
                  {portal.icon}
                </div>

                {/* Text */}
                <h3 className="text-white/50 font-semibold text-sm">
                  {portal.label}
                </h3>
                <p className="text-white/20 text-xs mt-1">
                  {UNLOCK_REASONS[portal.id] || portal.description}
                </p>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

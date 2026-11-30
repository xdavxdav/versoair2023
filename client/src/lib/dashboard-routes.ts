import type { AuthUser } from "@/contexts/AuthContext";
import { hasGeoAdminFreeAccess } from "@shared/geoadmin-access-policy";

export interface DashboardDestination {
  path: string;
  label: string;
}

export interface DashboardTheme {
  shell: string;
  accent: string;
  primary: string;
  secondary: string;
  label: string;
}

export type AccountFamily =
  | "general"
  | "geo-admin"
  | "artist"
  | "artisan"
  | "streamer"
  | "contractor"
  | "staff";

export type DashboardAccountId =
  | "general"
  | "business"
  | "geo-admin"
  | "artist"
  | "streamer"
  | "contractor"
  | "staff";

export interface DashboardAccountOption {
  id: DashboardAccountId;
  label: string;
}

const DASHBOARD_ACCOUNTS: readonly DashboardAccountOption[] = [
  { id: "general", label: "General Account" },
  { id: "business", label: "Business" },
  { id: "geo-admin", label: "Geo Admin" },
  { id: "artist", label: "Artist" },
  { id: "streamer", label: "Streamer" },
  { id: "contractor", label: "Contractor" },
  { id: "staff", label: "Staff" },
];

const DASHBOARD_ACCOUNT_LABELS: Record<DashboardAccountId, string> = {
  general: "General Account",
  business: "Business",
  "geo-admin": "Geo Admin",
  artist: "Artist",
  streamer: "Streamer",
  contractor: "Contractor",
  staff: "Staff",
};

const STAFF_ROLES = new Set(["admin", "moderator", "superuser", "tsr"]);
const STREAMER_ALIASES = new Set([
  "streamer",
  "listener",
  "creator",
  "music",
  "musical",
  "musical-universe",
  "streaming",
]);
const JOB_SEEKER_ALIASES = new Set([
  "job-seeker",
  "job_seeker",
  "jobseeker",
  "career-seeker",
  "career_seeker",
]);
const BUSINESS_ALIASES = new Set([
  "business",
  "business_owner",
  "careers",
  "employer",
]);

function isFreeGeoAdminTier(
  user: AuthUser | null | undefined,
  role: string,
): boolean {
  const tier = String(
    user?.subscriptionTier ?? user?.subscription_tier ?? "free",
  ).toLowerCase();
  return hasGeoAdminFreeAccess({ role, isAdmin: user?.isAdmin, tier });
}

export function getAccountFamily(
  user: AuthUser | null | undefined,
): AccountFamily {
  const role = normalizeAccountRoleFromEmail(
    user?.email,
    user?.role,
  ).toLowerCase();
  const portals = (user?.portals || []).map((portal) => portal.toLowerCase());

  if (STAFF_ROLES.has(role)) return "staff";
  // The server lists "geo-admin" for every free account because they all get the
  // read-only view. That is a perk, not who the account is, so it only decides
  // the family for a geo-admin role or a paid plan and otherwise yields to the
  // portal the account actually unlocked (artist, contractor, careers, ...).
  if (
    role === "geo-admin" ||
    (portals.includes("geo-admin") && !isFreeGeoAdminTier(user, role))
  )
    return "geo-admin";
  if (role === "artist" || user?.hasArtistProfile || portals.includes("artist"))
    return "artist";
  if (role === "artisan" || portals.includes("artisan")) return "artisan";
  if (
    role === "contractor" ||
    user?.isContractor ||
    portals.includes("contractor")
  )
    return "contractor";
  if (portals.includes("community")) return "general";
  if (
    STREAMER_ALIASES.has(role) ||
    portals.includes("music") ||
    portals.includes("musical")
  )
    return "streamer";

  return "general";
}

export function getDashboardAccountOptions(
  user: AuthUser | null | undefined,
  hasBusiness: boolean,
): DashboardAccountOption[] {
  if (!user) return [];

  const role = normalizeAccountRoleFromEmail(
    user.email,
    user.role,
  ).toLowerCase();
  const portals = (user.portals || []).map((portal) => portal.toLowerCase());
  const isStaff = STAFF_ROLES.has(role);
  const available = new Set<DashboardAccountId>(["general"]);

  // The server lists "streamer" for every account, so it only counts when the
  // account itself is a streamer/creator (or staff).
  if (
    isStaff ||
    STREAMER_ALIASES.has(role) ||
    portals.includes("music") ||
    portals.includes("musical")
  ) {
    available.add("streamer");
  }
  if (isStaff) available.add("staff");
  if (isStaff || hasBusiness) available.add("business");
  if (
    isStaff ||
    role === "geo-admin" ||
    portals.includes("geo-admin")
  ) {
    available.add("geo-admin");
  }
  if (
    isStaff ||
    role === "artist" ||
    user.hasArtistProfile ||
    portals.includes("artist")
  ) {
    available.add("artist");
  }
  if (
    isStaff ||
    role === "contractor" ||
    user.isContractor ||
    portals.includes("contractor")
  ) {
    available.add("contractor");
  }

  return DASHBOARD_ACCOUNTS.filter((account) => available.has(account.id));
}

export function getSelectedDashboardAccount(
  user: AuthUser | null | undefined,
  options: readonly DashboardAccountOption[],
  requestedAccount: string | null,
): DashboardAccountId {
  const selected = options.find((account) => account.id === requestedAccount);
  if (selected) return selected.id;

  const family = getAccountFamily(user);
  if (family === "staff" && options.some((account) => account.id === "staff")) {
    return "staff";
  }
  if (
    family === "general" &&
    options.some((account) => account.id === "business")
  ) {
    return "business";
  }
  if (family !== "artisan" && options.some((account) => account.id === family)) {
    return family;
  }

  return "general";
}

/** The page an account choice opens: its real portal, not a re-themed copy of /dashboard. */
export function getDashboardAccountPath(
  account: DashboardAccountId,
  user: AuthUser | null | undefined,
): string {
  switch (account) {
    case "staff":
      return "/geo-admin/workspace";
    case "geo-admin":
      return getGeoAdminDestination(user).path;
    case "artist":
      return "/artist-portal/dashboard";
    case "streamer":
      return "/stream";
    case "contractor":
      return "/contracts";
    case "business":
      return "/dashboard?account=business";
    case "general":
    default:
      return "/dashboard?account=general";
  }
}

export function getDashboardAccountLabel(account: DashboardAccountId): string {
  return DASHBOARD_ACCOUNT_LABELS[account];
}

export function getDashboardTheme(
  user: AuthUser | null | undefined,
): DashboardTheme {
  const family = getAccountFamily(user);

  switch (family) {
    case "staff":
      return {
        shell: "bg-gradient-to-br from-amber-100 via-orange-50 to-rose-50",
        accent: "from-amber-500 to-orange-500",
        primary: "text-amber-700",
        secondary: "text-orange-600",
        label: "Staff Portal",
      };
    case "geo-admin":
      return {
        shell: "bg-gradient-to-br from-yellow-100 via-amber-50 to-orange-50",
        accent: "from-yellow-500 to-amber-500",
        primary: "text-yellow-700",
        secondary: "text-orange-600",
        label: "Geo Admin",
      };
    case "artist":
      return {
        shell: "bg-gradient-to-br from-rose-950 via-fuchsia-950 to-amber-950",
        accent: "from-rose-500 to-amber-400",
        primary: "text-rose-200",
        secondary: "text-amber-200",
        label: "Artist Portal",
      };
    case "artisan":
      return {
        shell: "bg-gradient-to-br from-amber-50 via-white to-teal-50",
        accent: "from-amber-600 to-teal-600",
        primary: "text-amber-800",
        secondary: "text-teal-700",
        label: "Artisan Portal",
      };
    case "streamer":
      return {
        shell: "bg-gradient-to-br from-slate-50 via-white to-fuchsia-50",
        accent: "from-violet-600 to-fuchsia-600",
        primary: "text-violet-800",
        secondary: "text-fuchsia-700",
        label: "Musical Universe",
      };
    case "contractor":
      return {
        shell: "bg-gradient-to-br from-amber-950 via-teal-900 to-amber-900",
        accent: "from-amber-500 to-amber-400",
        primary: "text-amber-200",
        secondary: "text-amber-200",
        label: "Contractor Portal",
      };
    case "general":
    default:
      return {
        shell: "bg-gradient-to-br from-sky-50 via-white to-cyan-50",
        accent: "from-sky-500 to-cyan-500",
        primary: "text-sky-700",
        secondary: "text-cyan-600",
        label: "General Account",
      };
  }
}

export function normalizeAccountRoleFromEmail(
  _email?: string,
  fallbackRole?: string,
): string {
  const normalizedRole = (fallbackRole || "").toLowerCase();

  if (
    normalizedRole &&
    [
      "admin",
      "moderator",
      "superuser",
      "tsr",
      "artist",
      "creator",
      "streamer",
      "music",
      "geo-admin",
      "contractor",
      "artisan",
      "business",
      "business_owner",
      "employer",
      "job-seeker",
      "job_seeker",
      "jobseeker",
      "career-seeker",
      "career_seeker",
      "user",
    ].includes(normalizedRole)
  ) {
    return normalizedRole;
  }

  return normalizedRole || "user";
}

/**
 * Where GeoAdmin opens for this account: the staff workspace, the full
 * dashboard for paid plans, or the read-only view every free account has.
 */
export function getGeoAdminDestination(
  user: AuthUser | null | undefined,
): DashboardDestination {
  const role = normalizeAccountRoleFromEmail(
    user?.email,
    user?.role,
  ).toLowerCase();

  if (STAFF_ROLES.has(role)) {
    return { path: "/geo-admin/workspace", label: "Staff Dashboard" };
  }

  return isFreeGeoAdminTier(user, role)
    ? {
        path: "/dashboard?account=geo-admin&from=geoadmin",
        label: "GeoAdmin Basic Dashboard",
      }
    : { path: "/geo-admin", label: "GeoAdmin Dashboard" };
}

export function getDashboardDestination(
  user: AuthUser | null | undefined,
): DashboardDestination {
  const role = normalizeAccountRoleFromEmail(
    user?.email,
    user?.role,
  ).toLowerCase();
  const portals = (user?.portals || []).map((portal) => portal.toLowerCase());

  if (STAFF_ROLES.has(role)) {
    return { path: "/geo-admin/workspace", label: "Staff Dashboard" };
  }

  const family = getAccountFamily(user);
  if (family === "geo-admin") {
    return getGeoAdminDestination(user);
  }

  if (
    family === "general" &&
    (JOB_SEEKER_ALIASES.has(role) ||
      portals.some((portal) => JOB_SEEKER_ALIASES.has(portal)) ||
      BUSINESS_ALIASES.has(role) ||
      portals.some((portal) => BUSINESS_ALIASES.has(portal)))
  ) {
    return {
      path: "/services/careers/dashboard",
      label: "Careers Dashboard",
    };
  }

  switch (family) {
    case "staff":
      return { path: "/geo-admin/workspace", label: "Staff Dashboard" };
    case "artist":
      return { path: "/artist-portal/dashboard", label: "Artist Dashboard" };
    case "artisan":
      return { path: "/artisans-portal", label: "Artisan Dashboard" };
    case "streamer":
      return { path: "/stream", label: "Musical Universe" };
    case "contractor":
      return { path: "/contracts", label: "Contractor Dashboard" };
    case "general":
    default:
      return { path: "/dashboard", label: "Dashboard" };
  }
}

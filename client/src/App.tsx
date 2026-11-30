import { Switch, Route, Link, useLocation, Redirect } from "wouter";
import { Home as HomeIcon } from "lucide-react";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuthContext } from "@/contexts/AuthContext";
import { CallProvider } from "@/contexts/CallContext";
import { usePortalAccess } from "@/hooks/usePortalAccess";
import { PORTAL_ORDER } from "@/lib/portal-access";
import { PORTALS } from "@/components/TopNav";
import ThemeToggle from "@/components/ThemeToggle";
import { CountryProvider } from "@/contexts/CountryContext";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { AudioProvider, useAudio } from "@/lib/audio-context";
import AudioPlayer from "@/components/audio/AudioPlayer";
import InactivityGuard from "@/components/InactivityGuard";
import ErrorBoundary from "@/components/ErrorBoundary";
import {
  useState,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  lazy,
  Suspense,
} from "react";
import { trackPageView, initializeGTMSession } from "./lib/gtag-tracking";
import { isContentNavPath } from "@/components/ContentNav";
import { isVxppRoute } from "@/lib/vxpp-routes";
import { MUSIC_ROUTE_PREFIXES } from "@/lib/music-routes";
import { useRouteScrollRestoration } from "@/hooks/use-route-scroll-restoration";
import { useFooterVisibility } from "@/hooks/use-footer-visibility";
const ContentNav = lazy(() => import("@/components/ContentNav"));
const VxppShell = lazy(() => import("@/components/vxpp/VxppShell"));
import QuickSignIn from "@/components/QuickSignIn";
import { MessagesPage } from "@/components/TwitterMessenger";
import { BETA_SCOPE_FREEZE, isBetaRoute } from "@/lib/beta-route-access";
import { getLegacySignInRedirect } from "@/lib/auth-route-redirect";

// ─────────────────────────────────────────────────────
// 🏠 Public Pages (lazy-loaded — only fetched when navigated to)
// ─────────────────────────────────────────────────────
// Home is loaded eagerly (not lazy) — it's the landing page almost every
// cold visit hits first, so lazy-loading it just adds an extra network
// round-trip behind the Suspense fallback, making the initial load feel
// much longer than it needs to be.
import Home from "@/pages/home";
const About = lazy(() => import("@/pages/about"));
const Contact = lazy(() => import("@/pages/contact"));
const Demo = lazy(() => import("@/pages/demo"));
const Industries = lazy(() => import("@/pages/industries"));
const Pricing = lazy(() => import("@/pages/pricing"));
const ArtistsBetaPage = lazy(() =>
  import("@/pages/beta-audience").then((module) => ({
    default: module.ArtistsBetaPage,
  })),
);
const BusinessesBetaPage = lazy(() =>
  import("@/pages/beta-audience").then((module) => ({
    default: module.BusinessesBetaPage,
  })),
);
const ListenersBetaPage = lazy(() =>
  import("@/pages/beta-audience").then((module) => ({
    default: module.ListenersBetaPage,
  })),
);
const Blog = lazy(() => import("@/pages/blog"));
const FaqPage = lazy(() => import("@/pages/faq"));
const Profile = lazy(() => import("@/pages/profile"));
const UserProfile = lazy(() => import("@/pages/user-profile"));
const Marketplace = lazy(() => import("@/pages/marketplace"));
const ArtAndArtisanat = lazy(() => import("@/pages/art-and-artisanat"));
const ArtisanProfilePage = lazy(() => import("@/pages/artisan-profile"));
const SystemStatus = lazy(() => import("@/pages/status"));
const Partners = lazy(() => import("@/pages/partners"));
const GetInvolved = lazy(() => import("@/pages/get-involved"));
const VHeartzPage = lazy(() => import("@/pages/vheartz"));
const Impact = lazy(() => import("@/pages/impact"));
const HubPage = lazy(() => import("@/pages/hub"));
const NotFound = lazy(() => import("@/pages/not-found"));
const ImportBusiness = lazy(() => import("@/pages/import-business"));

// ─────────────────────────────────────────────────────
// 🏢 Sector Pages (lazy-loaded)
// ─────────────────────────────────────────────────────
const Commerce = lazy(() => import("@/pages/commerce"));
const Hotellerie = lazy(() => import("@/pages/hotellerie"));
const Batiment = lazy(() => import("@/pages/batiment"));
const Automobile = lazy(() => import("@/pages/automobile"));
const Finances = lazy(() => import("@/pages/finances"));
const Divertissement = lazy(() => import("@/pages/divertissement"));
const Sante = lazy(() => import("@/pages/sante"));
const Logement = lazy(() => import("@/pages/logement"));
const Reservations = lazy(() => import("@/pages/reservations"));
const BusinessesDirectory = lazy(() => import("@/pages/businesses-directory"));
const BusinessDetail = lazy(() => import("@/pages/business-detail"));
const CategoryDetail = lazy(() => import("@/pages/category-detail"));
const AnnuaireTV = lazy(() => import("@/pages/annuaire-tv"));
const DatabaseResults = lazy(() => import("@/pages/database-results"));

// ─────────────────────────────────────────────────────
// 📋 Services & Careers (lazy-loaded)
// ─────────────────────────────────────────────────────
const Services = lazy(() => import("@/pages/services"));
const News = lazy(() => import("@/pages/news"));
const Careers = lazy(() => import("@/pages/services/careers"));
const CareersPortal = lazy(() => import("@/pages/careers-portal"));
const Contractors = lazy(() => import("@/pages/services/contractors"));
const Contracts = lazy(() => import("@/pages/contracts"));
const Tickets = lazy(() => import("@/pages/tickets"));

// ─────────────────────────────────────────────────────
// 🎨 Cultural & Artisan Portal (lazy-loaded)
// ─────────────────────────────────────────────────────
const ArtisansDirectory = lazy(() => import("@/pages/artisans"));
const ArtisansPortal = lazy(() => import("@/pages/artisans-portal"));
const CulturalPrograms = lazy(() => import("@/pages/programs"));
const Communities = lazy(() => import("@/pages/communities"));
const CommunitySlugPage = lazy(() => import("@/pages/community-slug"));
const CommunityDetail = lazy(() => import("@/pages/community"));
const ArtisanWorkshops = lazy(() => import("@/pages/artisan-workshops"));
const EventsPage = lazy(() => import("@/pages/events"));
const EventDetailPage = lazy(() => import("@/pages/event-detail"));
const ArtistPortalWelcome = lazy(() => import("@/pages/artist-portal-welcome"));
const ArtistPortalDashboard = lazy(() => import("@/pages/artist-portal"));
const ArtistDirectory = lazy(() => import("@/pages/artist-directory"));
const ArtistBioPage = lazy(() => import("@/pages/artist-bio"));

// Stable wrapper components — MUST be defined at module level (not inline)
// so React keeps the same component identity across re-renders.
const ArtistPortalWelcomePage = (props: any) => {
  const { user } = useAuthContext();
  const { canAccessArtist, isLoading } = usePortalAccess();
  // Signed in without artist access: no login form, just every portal to open
  if (user && !isLoading && !canAccessArtist) {
    const links = PORTAL_ORDER.filter((id) => PORTALS[id]);
    return (
      <div className="flex min-h-[60vh] items-center justify-center px-4 pt-16 text-slate-900 dark:text-white">
        <div className="w-full max-w-md rounded-2xl border border-violet-200 bg-white p-6 text-center shadow-md dark:border-white/10 dark:bg-white/5 dark:shadow-none">
          <h1 className="text-lg font-semibold">You're signed in</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-white/60">
            {user.name || user.email} · open a portal
          </p>
          <div className="mt-4 grid gap-2">
            {links.map((id) => (
              <Link
                key={id}
                href={PORTALS[id].path}
                className="rounded-lg bg-violet-100 px-3 py-2 text-sm font-medium text-violet-900 hover:bg-violet-200 dark:bg-white/10 dark:text-white dark:hover:bg-white/20"
              >
                {PORTALS[id].label}
              </Link>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <Suspense fallback={<PageLoader />}>
      <ArtistPortalWelcome {...props} />
    </Suspense>
  );
};
const IdGuide = lazy(() => import("@/pages/id-guide"));
const OngCulturelle = lazy(() => import("@/pages/ong-culturelle"));

// ─────────────────────────────────────────────────────
// 🔐 Authentication (lazy-loaded)
// ─────────────────────────────────────────────────────
const SignIn = lazy(() => import("@/pages/signin"));
const SignInSimple = lazy(() => import("@/pages/signin-simple"));
const OAuthComplete = lazy(() => import("@/pages/oauth-complete"));
const ApplyPage = lazy(() => import("@/pages/apply"));
const BusinessRequestPage = lazy(() => import("@/pages/business-request"));
const ProfileRequestPage = lazy(() => import("@/pages/profile-request"));

// ─────────────────────────────────────────────────────
// 🌍 Geo Admin Portal (lazy-loaded)
// ─────────────────────────────────────────────────────
const GeoAdminPage = lazy(() => import("@/pages/geo-admin"));
const AuthRecoveryPage = lazy(() => import("@/pages/auth-recovery"));
const BusinessVerification = lazy(
  () => import("@/pages/business-verification"),
);
const ImmobilierPortal = lazy(() => import("@/pages/immobilier-portal"));
const CredentialsVault = lazy(() => import("@/pages/credentials-vault"));

// ─────────────────────────────────────────────────────
// 🛡️ Admin HQ (lazy-loaded)
// ─────────────────────────────────────────────────────
const Dashboard = lazy(() => import("@/pages/dashboard"));
const AdminDashboard = lazy(() => import("@/pages/dashboard-admin"));
const DatabaseManagementCenter = lazy(
  () => import("@/components/DatabaseManagementCenter"),
);
const VerificationPage = lazy(() => import("@/pages/admin/verification"));
const BusinessVerificationQueuePage = lazy(
  () => import("@/pages/admin/business-verification"),
);
const AdminTicketManagement = lazy(
  () => import("@/pages/admin/ticket-management"),
);
const ProfileReviewPage = lazy(() => import("@/pages/admin/profile-review"));
const StreamRoyaleAdmin = lazy(() => import("@/pages/streamroyale-admin"));
const StreamRoyaleReview = lazy(() => import("@/pages/streamroyale-review"));
const PurgatoireAdmin = lazy(() => import("@/pages/admin/purgatoire"));
const ArtistContractsAdmin = lazy(
  () => import("@/pages/admin/artist-contracts"),
);
const ProfileRequestsAdmin = lazy(
  () => import("@/pages/admin/profile-requests"),
);
const InventoryDashboard = lazy(() => import("@/pages/inventory-dashboard"));

// ─────────────────────────────────────────────────────
// 🔒 Route Guards (kept eager — lightweight)
// ─────────────────────────────────────────────────────
import ProtectedRoute from "@/components/ProtectedRoute";

// ─────────────────────────────────────────────────────
// ❓ Help & Support (lazy-loaded)
// ─────────────────────────────────────────────────────
const SAV = lazy(() => import("@/pages/sav"));
const VersoAI = lazy(() => import("@/pages/versoai"));
const HelpCenter = lazy(() => import("@/pages/help"));
const AccountHelp = lazy(() => import("@/pages/help/account"));
const PaymentsHelp = lazy(() => import("@/pages/help/payments"));
const DeliveryHelp = lazy(() => import("@/pages/help/delivery"));
const ProductHelp = lazy(() => import("@/pages/help/product"));
const ReturnsHelp = lazy(() => import("@/pages/help/returns"));
const GuaranteeHelp = lazy(() => import("@/pages/help/guarantee"));

// ─────────────────────────────────────────────────────
// 💳 Billing & Ads (lazy-loaded)
// ─────────────────────────────────────────────────────
const BillingPage = lazy(() => import("@/pages/billing"));
const CardVaultPage = lazy(() => import("@/pages/card-vault"));
const PayPalPortal = lazy(() => import("@/pages/paypal-portal"));
const AdCampaignsPage = lazy(() => import("@/pages/ad-campaigns"));

// ─────────────────────────────────────────────────────
// 📖 Developer & Docs (lazy-loaded)
// ─────────────────────────────────────────────────────
const APIDocumentation = lazy(() => import("@/pages/api"));
const APITestPage = lazy(() => import("@/pages/api-test"));
const Documentation = lazy(() => import("@/pages/docs"));

// ─────────────────────────────────────────────────────
// ⚖️ Legal Pages (lazy-loaded)
// ─────────────────────────────────────────────────────
const PrivacyPolicy = lazy(() => import("@/pages/privacy"));
const TermsOfService = lazy(() => import("@/pages/terms"));
const AcceptableUsePolicy = lazy(() => import("@/pages/aup"));
const CookiePolicy = lazy(() => import("@/pages/cookies"));
const GDPRCompliance = lazy(() => import("@/pages/gdpr"));
const InformationHub = lazy(() => import("@/pages/information"));

// ─────────────────────────────────────────────────────
// 👥 Team & Sponsors (lazy-loaded)
// ─────────────────────────────────────────────────────
const SponsorsDirectory = lazy(() => import("@/pages/sponsors-directory"));
const Sponsorship = lazy(() => import("@/pages/sponsorship"));

// ─────────────────────────────────────────────────────
// 🎧 Streaming Platform (lazy-loaded)
// ─────────────────────────────────────────────────────
const StreamPage = lazy(() => import("@/pages/stream"));
const TrackDetailPage = lazy(() => import("@/pages/track-detail"));
const ArtistCataloguePage = lazy(() => import("@/pages/artist-catalogue"));
const SessionsPage = lazy(() => import("@/pages/sessions"));
const SessionDetailPage = lazy(() => import("@/pages/session-detail"));
const MyLiveSessionsPage = lazy(() => import("@/pages/my-live-sessions"));
const LibraryPage = lazy(() => import("@/pages/library"));
const AnalyticsStreamingPage = lazy(
  () => import("@/pages/analytics-streaming"),
);
const ArenaContestPage = lazy(() => import("@/pages/arena-contest"));
const RevenuePulsePage = lazy(() => import("@/pages/revenue-pulse"));
const ArcadePage = lazy(() => import("@/pages/arcade"));
const ListenerPortal = lazy(() => import("@/pages/listener-portal"));
const StreamerPortal = lazy(() => import("@/pages/streamer-portal"));

// ─────────────────────────────────────────────────────
// 🎹 Musical Universe (lazy-loaded)
// ─────────────────────────────────────────────────────
const MusicDashboard = lazy(() => import("@/pages/music/dashboard"));
const BeatmakerStudio = lazy(() => import("@/pages/music/beatmaker-studio"));
const VersaVidsStudio = lazy(() => import("@/pages/music/versavids-studio"));
const MusicVault = lazy(() => import("@/pages/music/vault"));
const MusicRoyalties = lazy(() => import("@/pages/music/royalties"));
const MusicLibrary = lazy(() => import("@/pages/music/library"));

// ─────────────────────────────────────────────────────
// 📢 Marketing Platform (lazy-loaded)
// ─────────────────────────────────────────────────────
const MarketingHub = lazy(() => import("@/pages/marketing-hub"));
const JournalPage = lazy(() => import("@/pages/marketing-journal"));
const PacksPage = lazy(() => import("@/pages/marketing-packs"));
const PrintServicesPage = lazy(() => import("@/pages/marketing-print"));
const NewslettersPage = lazy(() => import("@/pages/marketing-newsletters"));
const CartPage = lazy(() => import("@/pages/marketing-cart"));
const OrderTrackingPage = lazy(() => import("@/pages/marketing-orders"));
const AdminPrintshop = lazy(() => import("@/pages/admin-printshop"));
const GeoInsightsPage = lazy(() => import("@/pages/geo-insights"));

// ─────────────────────────────────────────────────────
// 🧩 Layout Components
// ─────────────────────────────────────────────────────
import Footer from "@/components/ui/footer";
import VHeartzFooter from "@/components/ui/vheartz-footer";
import Navbar from "@/components/ui/navbar";
const BlogNavbar = lazy(() => import("@/components/BlogNavbar"));
const TopNav = lazy(() => import("@/components/TopNav"));
const LocationPanel = lazy(() => import("@/components/ui/location-panel"));
const MusicPortal = lazy(() => import("@/components/ui/music-portal"));
import { PageLoader, LoadingOverlay } from "@/components/ui/app-loader";
import NavigationProgress from "@/components/ui/NavigationProgress";
import ReportIssueNudge from "@/components/ReportIssueNudge";
const PullToRefresh = lazy(() => import("@/components/PullToRefresh"));
const TestimonialsFloating = lazy(
  () => import("@/components/ui/testimonials-floating"),
);
const TeamSection = lazy(() =>
  import("@/components/ui/team-section").then((m) => ({
    default: m.TeamSection,
  })),
);
const MobileMenuBubble = lazy(() =>
  import("@/components/ui/mobile-menu-bubble").then((m) => ({
    default: m.MobileMenuBubble,
  })),
);
const VersoAIChat = lazy(() => import("@/components/VersoAIChat"));
import MessengerLauncher from "@/components/messenger/MessengerLauncher";
import NotificationCenter from "@/components/NotificationCenter";
import { CountryDropdown } from "@/components/CountryDropdown";
import GeoAdminMarketStatusBanner, {
  useMarketBannerPinned,
} from "@/components/GeoAdminMarketStatusBanner";
import { LanguageProvider, useLanguage } from "@/components/LanguageSwitcher";
import { LoadingProvider, useLoading } from "@/hooks/use-loading";
import {
  getClientBlockedPaths,
  isPageBlocked,
  useDisableBlockedPageLinks,
  usePageReadiness,
} from "@/hooks/use-page-readiness";
import { isLocalPreviewOnlyPath } from "@shared/page-readiness";
import { authenticatedFetch } from "@/lib/auth";

function getPageTitle(pathname: string) {
  if (pathname.startsWith("/vheartz")) return "vHeartz";
  if (
    pathname.startsWith("/music") ||
    pathname.startsWith("/stream") ||
    pathname.startsWith("/track") ||
    pathname.startsWith("/artist-portal")
  )
    return "Musical Universe";
  if (
    pathname.startsWith("/community") ||
    pathname.startsWith("/blog") ||
    pathname.startsWith("/communities")
  )
    return "Community Hub";
  if (
    pathname.startsWith("/commerce") ||
    pathname.startsWith("/business") ||
    pathname.startsWith("/hotellerie") ||
    pathname.startsWith("/batiment") ||
    pathname.startsWith("/automobile") ||
    pathname.startsWith("/finances") ||
    pathname.startsWith("/divertissement") ||
    pathname.startsWith("/sante") ||
    pathname.startsWith("/geo-admin")
  )
    return "Verso Air Business";
  if (pathname.startsWith("/vault") || pathname.startsWith("/sys/"))
    return "Vault";
  if (pathname.startsWith("/profile")) return "Profile";
  if (pathname.startsWith("/user/")) return "Member Profile";
  if (pathname.startsWith("/dashboard") || pathname.startsWith("/admin"))
    return "Dashboard";
  return "Verso Air";
}

function getDocumentTitle(pathname: string) {
  const path = pathname.split(/[?#]/, 1)[0].replace(/\/+$/, "") || "/";
  const titles: Record<string, string> = {
    "/": "Verso Air Inc.",
    "/vheartz": "vHeartz",
    "/about": "About Verso Air",
    "/about-us": "About Verso Air",
    "/businesses-directory": "Business Directory",
    "/commerce": "Commerce Directory",
    "/hotellerie": "Hospitality Directory",
    "/batiment": "Construction Directory",
    "/automobile": "Automotive Directory",
    "/finances": "Financial Services Directory",
    "/divertissement": "Entertainment Directory",
    "/services/careers": "Careers",
    "/career": "Careers",
    "/help": "Help Center",
    "/docs": "Help Center",
    "/contact": "Contact Verso Air",
    "/marketplace": "Marketplace",
    "/logement": "Property Listings",
    "/reservations": "Property Reservations",
    "/stream": "Music Streaming",
    "/sessions": "Listening Sessions",
    "/artist-portal": "Artist Portal",
    "/geo-admin": "Geo Admin",
    "/messages": "Messages",
    "/pricing": "Plans and Pricing",
    "/partners": "Partners",
    "/privacy": "Privacy Policy",
    "/terms": "Terms of Service",
    "/cookies": "Cookie Policy",
    "/aup": "Acceptable Use Policy",
  };
  if (titles[path]) return titles[path];
  if (path.startsWith("/business/")) return "Business Profile";
  if (path.startsWith("/profiles/")) return "Community Profile";
  if (path.startsWith("/user/")) return "Member Profile";
  if (path.startsWith("/sessions/")) return "Listening Session";
  if (path.startsWith("/artistes/")) return "Artist Biography";

  const sectionTitle = getPageTitle(path);
  const segments = path.split("/").filter(Boolean);
  const lastSegment = segments[segments.length - 1];
  if (sectionTitle !== "Verso Air" && sectionTitle !== "Verso Air Business") {
    if (lastSegment) {
      return lastSegment
        .replace(/[-_]+/g, " ")
        .replace(/\b\w/g, (character) => character.toUpperCase());
    }
    return sectionTitle;
  }

  return lastSegment
    ? lastSegment
        .replace(/[-_]+/g, " ")
        .replace(/\b\w/g, (character) => character.toUpperCase())
    : sectionTitle;
}

// MessagesRoute now uses the real MessagesPage component from TwitterMessenger
// No need for a wrapper function — MessagesPage handles auth and rendering

// Suspense fallback — matches the cinematic LoadingOverlay so there's
// Main loader — shown while lazy chunks download and on every navigation.
function Router() {
  const [location] = useLocation();
  const { translateText: tr } = useLanguage();
  const readinessQuery = usePageReadiness();
  const publicBlockedPaths = readinessQuery.data?.blockedPaths;
  const blockedPaths = useMemo(
    () => getClientBlockedPaths(publicBlockedPaths ?? []),
    [publicBlockedPaths],
  );
  useDisableBlockedPageLinks(blockedPaths, {
    label: tr("Coming soon"),
    message: tr("This page is not available yet"),
  });
  const pageIsBlocked = isPageBlocked(location, blockedPaths);
  const [adminPreview, setAdminPreview] = useState<{
    path: string;
    status: "checking" | "allowed" | "denied" | "error";
    message?: string;
  } | null>(null);
  useEffect(() => {
    if (!pageIsBlocked) return;
    if (isLocalPreviewOnlyPath(location)) {
      setAdminPreview({ path: location, status: "denied" });
      return;
    }
    const controller = new AbortController();
    setAdminPreview({ path: location, status: "checking" });
    authenticatedFetch("/api/page-readiness/admin", {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.ok) {
          setAdminPreview({ path: location, status: "allowed" });
          return;
        }
        if (response.status === 401 || response.status === 403) {
          setAdminPreview({ path: location, status: "denied" });
          return;
        }
        throw new Error((await response.text()) || response.statusText);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setAdminPreview({
          path: location,
          status: "error",
          message:
            error instanceof Error
              ? error.message
              : "Admin preview access could not be checked.",
        });
      });
    return () => controller.abort();
  }, [location, pageIsBlocked]);

  if (BETA_SCOPE_FREEZE && !isBetaRoute(location)) {
    return <Redirect to="/" />;
  }

  if (readinessQuery.isPending) {
    return <PageReadinessMessage title="Checking page availability…" />;
  }
  if (readinessQuery.isError) {
    return (
      <PageReadinessMessage
        title="Page availability could not be checked."
        detail={readinessQuery.error.message}
        onRetry={() => void readinessQuery.refetch()}
      />
    );
  }
  if (pageIsBlocked && adminPreview?.path !== location) {
    return <PageReadinessMessage title="Checking access…" />;
  }
  if (pageIsBlocked && adminPreview?.status === "checking") {
    return <PageReadinessMessage title="Checking access…" />;
  }
  if (pageIsBlocked && isLocalPreviewOnlyPath(location)) {
    return <PageUnavailable />;
  }
  if (pageIsBlocked && adminPreview?.status === "error") {
    return (
      <PageReadinessMessage
        title="Page access could not be verified."
        detail={adminPreview.message}
      />
    );
  }
  if (pageIsBlocked && adminPreview?.status === "denied") {
    return <PageUnavailable />;
  }

  return (
    <Switch>
      {/* ═══════════════════════════════════════════════
          🏠 PUBLIC — Marketing & informational pages
          ═══════════════════════════════════════════════ */}
      <Route path="/" component={Home} />
      <Route path="/podcast">{() => <Redirect to="/blog" />}</Route>
      <Route path="/artist-directory">{() => <Redirect to="/artistes" />}</Route>
      <Route path="/account">{() => <Redirect to="/profile" />}</Route>
      <Route path="/jobs">{() => <Redirect to="/services/careers" />}</Route>
      <Route path="/directory">{() => <Redirect to="/businesses-directory" />}</Route>
      <Route path="/artisan">{() => <Redirect to="/artisans" />}</Route>
      <Route path="/billing">{() => <Redirect to="/account/billing" />}</Route>
      <Route path="/music/social">{() => <Redirect to="/blog" />}</Route>
      <Route path="/artist-portal/dashboard">{() => <Redirect to="/music/dashboard" />}</Route>
      <Route path="/contractor">{() => <Redirect to="/services/contractors" />}</Route>
      <Route path="/admin">
        {() => <Redirect to="/geo-admin/dashboard" />}
      </Route>
      <Route path="/finance">{() => <Redirect to="/finances" />}</Route>
      <Route path="/artist-catalogue">{() => <Redirect to="/artistes" />}</Route>
      <Route path="/streamroyale-admin">{() => <Redirect to="/admin/streamroyale" />}</Route>
      <Route path="/messages">
        {() => <ProtectedRoute component={MessagesPage} />}
      </Route>
      <Route path="/hub" component={HubPage} />
      <Route path="/about" component={About} />
      <Route path="/contact" component={Contact} />
      <Route path="/demo" component={Demo} />
      <Route path="/preview" component={Demo} />
      <Route path="/tour" component={Demo} />
      <Route path="/industries" component={Industries} />
      <Route path="/pricing" component={Pricing} />
      <Route path="/for-artists" component={ArtistsBetaPage} />
      <Route path="/for-businesses" component={BusinessesBetaPage} />
      <Route path="/for-listeners" component={ListenersBetaPage} />
      <Route path="/vxpp">{() => <Redirect to="/blog" />}</Route>
      <Route path="/blog" component={Blog} />
      <Route path="/faq" component={FaqPage} />
      <Route path="/profile">
        {() => <ProtectedRoute component={Profile} />}
      </Route>
      <Route path="/profile/settings">
        {() => <ProtectedRoute component={Profile} />}
      </Route>
      <Route path="/user/:id" component={UserProfile} />
      <Route path="/marketplace" component={Marketplace} />
      <Route path="/art-and-artisanat" component={ArtAndArtisanat} />
      <Route path="/profiles/:slug" component={ArtisanProfilePage} />
      <Route path="/sell">{() => <Redirect to="/marketplace" />}</Route>
      <Route path="/orders">
        {() => <Redirect to="/marketing/order-tracking" />}
      </Route>
      <Route path="/import-business" component={ImportBusiness} />
      <Route path="/status" component={SystemStatus} />
      <Route path="/partners" component={Partners} />
      <Route path="/get-involved" component={GetInvolved} />
      <Route path="/ong-culturelle" component={OngCulturelle} />
      <Route path="/vheartz" component={VHeartzPage} />
      <Route path="/vheatrz">
        {() => <Redirect to="/vheartz" />}
      </Route>
      <Route path="/artihuman-foundation">
        {() => <Redirect to="/vheartz" />}
      </Route>
      <Route path="/impact" component={Impact} />
      <Route path="/tickets">
        {() => <ProtectedRoute component={Tickets} />}
      </Route>
      <Route path="/account/billing">
        {() => <ProtectedRoute component={BillingPage} />}
      </Route>
      <Route path="/account/cards">
        {() => (
          <ProtectedRoute component={CardVaultPage} ownerOnly />
        )}
      </Route>
      <Route path="/account/paypal">
        {() => <ProtectedRoute component={PayPalPortal} />}
      </Route>
      <Route path="/ad-campaigns">
        {() => (
          <ProtectedRoute
            component={AdCampaignsPage}
            roles={["admin", "superuser", "moderator", "business_owner"]}
          />
        )}
      </Route>

      {/* ═══════════════════════════════════════════════
          🏢 SECTORS — Top-level for SEO & branding
          ═══════════════════════════════════════════════ */}
      <Route path="/commerce" component={Commerce} />
      <Route path="/hotellerie" component={Hotellerie} />
      <Route path="/batiment" component={Batiment} />
      <Route path="/automobile" component={Automobile} />
      <Route path="/finances" component={Finances} />
      <Route path="/divertissement" component={Divertissement} />
      <Route path="/sante" component={Sante} />
      <Route path="/logement" component={Logement} />
      <Route path="/reservations" component={Reservations} />
      <Route path="/businesses-directory" component={BusinessesDirectory} />
      <Route path="/business/:id" component={BusinessDetail} />
      <Route path="/category/:slug" component={CategoryDetail} />
      <Route path="/annuaire-tv" component={AnnuaireTV} />
      <Route path="/database-results" component={DatabaseResults} />

      {/* ═══════════════════════════════════════════════
          📋 SERVICES — Platform utilities & careers
          ═══════════════════════════════════════════════ */}
      <Route path="/services" component={Services} />
      <Route path="/news" component={News} />
      <Route path="/services/news" component={News} />
      <Route path="/services/careers" component={Careers} />
      <Route path="/services/careers/dashboard">
        {() => <ProtectedRoute component={CareersPortal} />}
      </Route>
      <Route path="/services/contractors" component={Contractors} />
      <Route path="/contracts">
        {() => <ProtectedRoute component={Contracts} />}
      </Route>

      {/* ═══════════════════════════════════════════════
          🎨 CULTURAL — Artisan & community portal
          ═══════════════════════════════════════════════ */}
      <Route path="/id-guide">
        <Suspense fallback={<PageLoader />}>
          <IdGuide />
        </Suspense>
      </Route>
      <Route path="/artisans" component={ArtisansDirectory} />
      <Route path="/artisans-portal">
        {() => <ProtectedRoute component={ArtisansPortal} />}
      </Route>
      <Route path="/artistes/:slug" component={ArtistBioPage} />
      <Route path="/artistes" component={ArtistDirectory} />
      {/* On unified domain: /artist-portal renders welcome page directly (no cross-domain redirect) */}
      <Route path="/artist-portal" component={ArtistPortalWelcomePage} />
      <Route
        path="/artist-portal/welcome"
        component={ArtistPortalWelcomePage}
      />

      <Route path="/programs" component={CulturalPrograms} />
      <Route path="/communities/:slug" component={CommunitySlugPage} />
      <Route path="/communities" component={Communities} />
      <Route path="/community" component={CommunityDetail} />
      <Route path="/artisan-workshops" component={ArtisanWorkshops} />
      <Route path="/events" component={EventsPage} />
      <Route path="/events/:slug" component={EventDetailPage} />

      {/* ═══════════════════════════════════════════════
          🔐 AUTH — Sign in & registration
          ═══════════════════════════════════════════════ */}
      <Route path="/auth/forgot-password" component={AuthRecoveryPage} />
      <Route path="/auth/reset-password" component={AuthRecoveryPage} />
      <Route path="/geo-admin/accept-invitation" component={AuthRecoveryPage} />
      <Route path="/auth/signin" component={SignIn} />
      <Route path="/auth/signup">
        {() => <Redirect to="/auth/signin?mode=register" />}
      </Route>
      <Route path="/auth/login" component={SignInSimple} />
      <Route path="/auth/oauth-complete" component={OAuthComplete} />
      <Route path="/auth/password">
        {() => <Redirect to="/auth/signin" />}
      </Route>
      {/* Legacy redirects */}
      <Route path="/signin">
        {() => (
          <Redirect to={getLegacySignInRedirect(window.location.search, window.location.hash)} />
        )}
      </Route>
      <Route path="/signup">
        {() => <Redirect to="/auth/signin?mode=register" />}
      </Route>
      <Route path="/signin-simple">{() => <Redirect to="/auth/login" />}</Route>

      {/* ═══════════════════════════════════════════════
          🎯 UNIFIED APPLY PAGE — Portal selection & registration
          ═══════════════════════════════════════════════ */}
      <Route path="/apply" component={ApplyPage} />
      <Route path="/apply/profile" component={ProfileRequestPage} />
      <Route path="/apply/business">
        {() => <ProtectedRoute component={BusinessRequestPage} />}
      </Route>

      {/* ═══════════════════════════════════════════════
          🌍 GEO ADMIN — Subscriber portal (auth required)
          ═══════════════════════════════════════════════ */}
      <Route path="/geo-admin" component={GeoAdminPage} />
      <Route path="/geo-insights" component={GeoInsightsPage} />
      <Route path="/geo-admin/business-verification">
        {() => <ProtectedRoute component={BusinessVerification} />}
      </Route>
      <Route path="/geo-admin/immobilier">{() => <ImmobilierPortal />}</Route>
      <Route path="/geo-admin/dashboard">
        {() => (
          <ProtectedRoute
            component={AdminDashboard}
            roles={["admin"]}
            unauthorizedRedirect="/geo-admin/workspace"
          />
        )}
      </Route>

      {/* ═══════════════════════════════════════════════
          🛡️ DASHBOARD — Unified portal dashboard (all authenticated users)
          ═══════════════════════════════════════════════ */}
      <Route path="/dashboard">
        {() => <ProtectedRoute component={Dashboard} />}
      </Route>
      <Route path="/admin/database">
        {() => (
          <ProtectedRoute
            component={DatabaseManagementCenter}
            ownerOnly
          />
        )}
      </Route>
      <Route path="/admin/verification">
        {() => (
          <ProtectedRoute component={VerificationPage} ownerOnly />
        )}
      </Route>
      <Route path="/admin/business-verification">
        {() => (
          <ProtectedRoute component={BusinessVerificationQueuePage} ownerOnly />
        )}
      </Route>
      <Route path="/admin/tickets">
        {() => (
          <ProtectedRoute component={AdminTicketManagement} roles={["admin", "moderator", "tsr"]} />
        )}
      </Route>
      <Route path="/geo-admin/workspace">
        {() => (
          <ProtectedRoute
            component={Tickets}
            roles={["admin", "moderator", "tsr"]}
            unauthorizedRedirect="/dashboard"
          />
        )}
      </Route>
      <Route path="/admin/profiles">
        {() => (
          <ProtectedRoute component={ProfileReviewPage} ownerOnly />
        )}
      </Route>
      <Route path="/admin/streamroyale">
        {() => (
          <ProtectedRoute component={StreamRoyaleAdmin} ownerOnly />
        )}
      </Route>
      <Route path="/admin/streamroyale/review">
        {() => (
          <ProtectedRoute component={StreamRoyaleReview} roles={["admin"]} />
        )}
      </Route>
      <Route path="/admin/purgatoire">
        {() => <ProtectedRoute component={PurgatoireAdmin} ownerOnly />}
      </Route>
      <Route path="/admin/contracts">
        {() => (
          <ProtectedRoute component={ArtistContractsAdmin} ownerOnly />
        )}
      </Route>
      <Route path="/admin/profile-requests">
        {() => <ProtectedRoute component={ProfileRequestsAdmin} ownerOnly />}
      </Route>
      {/* 🔐 Superuser-only credentials vault — secret path, no nav links */}
      <Route path="/sys/0x7f3a9c">
        {() => (
          <ProtectedRoute component={CredentialsVault} ownerOnly />
        )}
      </Route>

      {/* 📦 Inventory — sector-adaptive stock & product management dashboard */}
      <Route path="/inventory">
        {() => <ProtectedRoute component={InventoryDashboard} />}
      </Route>

      {/* ═══════════════════════════════════════════════
          ❓ HELP & SUPPORT
          ═══════════════════════════════════════════════ */}
      <Route path="/sav" component={SAV} />
      <Route path="/versoai">
        {() => (
          <ErrorBoundary
            fallback={
              <VersoAIErrorFallback
                title="VersoAI is temporarily unavailable."
              />
            }
          >
            <VersoAI />
          </ErrorBoundary>
        )}
      </Route>
      <Route path="/ai">{() => <Redirect to="/versoai" />}</Route>
      <Route path="/help" component={HelpCenter} />
      <Route path="/help/account" component={AccountHelp} />
      <Route path="/help/payments" component={PaymentsHelp} />
      <Route path="/help/delivery" component={DeliveryHelp} />
      <Route path="/help/product" component={ProductHelp} />
      <Route path="/help/returns" component={ReturnsHelp} />
      <Route path="/help/guarantee" component={GuaranteeHelp} />

      {/* ═══════════════════════════════════════════════
          📖 DEVELOPER & DOCS
          ═══════════════════════════════════════════════ */}
      <Route path="/api" component={APIDocumentation} />
      <Route path="/api-test" component={APITestPage} />
      <Route path="/docs" component={Documentation} />

      {/* ═══════════════════════════════════════════════
          ⚖️ LEGAL PAGES
          ═══════════════════════════════════════════════ */}
      <Route path="/privacy" component={PrivacyPolicy} />
      <Route path="/terms" component={TermsOfService} />
      <Route path="/aup" component={AcceptableUsePolicy} />
      <Route path="/cookies" component={CookiePolicy} />
      <Route path="/gdpr" component={GDPRCompliance} />
      <Route path="/information" component={InformationHub} />

      {/* ═══════════════════════════════════════════════
          👥 TEAM & SPONSORS
          ═══════════════════════════════════════════════ */}
      <Route path="/team/:memberId">{() => <Redirect to="/about" />}</Route>
      <Route path="/sponsor" component={SponsorsDirectory} />
      <Route path="/sponsor/:sponsorId">
        {() => <Redirect to="/sponsor" />}
      </Route>
      <Route path="/sponsorship" component={Sponsorship} />

      {/* ═══════════════════════════════════════════════
          🔁 LEGACY REDIRECTS — Keep old bookmarks alive
          ═══════════════════════════════════════════════ */}
      <Route path="/support">{() => <Redirect to="/sav" />}</Route>
      <Route path="/explore">{() => <Redirect to="/about" />}</Route>
      <Route path="/sectors">{() => <Redirect to="/about" />}</Route>
      <Route path="/careers">{() => <Redirect to="/services/careers" />}</Route>

      {/* ═══════════════════════════════════════════════
          📢 MARKETING — Journal, Packs, Print, Newsletters
          ═══════════════════════════════════════════════ */}
      <Route path="/marketing" component={MarketingHub} />
      <Route path="/marketing/journal" component={JournalPage} />
      <Route path="/marketing/packs" component={PacksPage} />
      <Route path="/marketing/print" component={PrintServicesPage} />
      <Route path="/marketing/newsletters" component={NewslettersPage} />
      <Route path="/marketing/cart" component={CartPage} />
      <Route path="/marketing/order-tracking">
        {() => <ProtectedRoute component={OrderTrackingPage} />}
      </Route>
      <Route path="/admin/printshop">
        {() => <ProtectedRoute component={AdminPrintshop} ownerOnly />}
      </Route>

      {/* ═══════════════════════════════════════════════
          🎧 STREAMING — Verso Air Stream platform
          ═══════════════════════════════════════════════ */}
      <Route path="/stream" component={StreamPage} />
      <Route path="/track/:id" component={TrackDetailPage} />
      <Route path="/artist-catalogue/:id" component={ArtistCataloguePage} />
      <Route path="/sessions/:id" component={SessionDetailPage} />
      <Route path="/sessions" component={SessionsPage} />
      <Route path="/library">
        {() => <ProtectedRoute component={LibraryPage} />}
      </Route>
      <Route path="/analytics">
        {() => <ProtectedRoute component={AnalyticsStreamingPage} />}
      </Route>
      <Route path="/arena" component={ArenaContestPage} />
      <Route path="/arena/:id" component={ArenaContestPage} />
      <Route path="/revenue-pulse" component={RevenuePulsePage} />
      <Route path="/arcade" component={ArcadePage} />
      <Route path="/listener-portal" component={ListenerPortal} />
      <Route path="/streamer-portal" component={StreamerPortal} />

      {/* ═══════════════════════════════════════════════
          🎹 MUSICAL UNIVERSE — Creator ecosystem
          ═══════════════════════════════════════════════ */}
      <Route path="/my-live-sessions">
        {() => <ProtectedRoute component={MyLiveSessionsPage} />}
      </Route>
      <Route path="/music">{() => <Redirect to="/music/dashboard" />}</Route>
      <Route path="/music/dashboard">
        {() => <ProtectedRoute component={MusicDashboard} />}
      </Route>
      <Route path="/music/studio">
        {() => <ProtectedRoute component={BeatmakerStudio} />}
      </Route>
      <Route path="/music/versavids">
        {() => <ProtectedRoute component={VersaVidsStudio} />}
      </Route>
      <Route path="/versavids">
        {() => <ProtectedRoute component={VersaVidsStudio} />}
      </Route>
      <Route path="/music/vault">
        {() => <ProtectedRoute component={MusicVault} />}
      </Route>
      <Route path="/music/royalties">
        {() => <ProtectedRoute component={MusicRoyalties} />}
      </Route>
      <Route path="/music/library">
        {() => <ProtectedRoute component={MusicLibrary} />}
      </Route>
      <Route path="/music/favorites">{() => <Redirect to="/library" />}</Route>
      <Route path="/music/insights">{() => <Redirect to="/analytics" />}</Route>
      <Route path="/music/live">{() => <Redirect to="/stream" />}</Route>
      <Route path="/music/settings">{() => <Redirect to="/profile" />}</Route>
      <Route path="/music/upgrade">{() => <Redirect to="/apply" />}</Route>
      <Route path="/streamroyale">{() => <Redirect to="/arena" />}</Route>
      <Route path="/royale">{() => <Redirect to="/arena" />}</Route>
      <Route path="/beatmaker">{() => <Redirect to="/music/studio" />}</Route>

      {/* 404 Fallback */}
      <Route component={NotFound} />
    </Switch>
  );
}

function PageReadinessMessage({
  title,
  detail,
  onRetry,
}: {
  title: string;
  detail?: string;
  onRetry?: () => void;
}) {
  const { translateText: tr } = useLanguage();
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-xl font-semibold text-slate-900 dark:text-white">
        {tr(title)}
      </h1>
      {detail && (
        <p
          role="alert"
          className="max-w-xl text-sm text-slate-600 dark:text-slate-300"
        >
          {detail}
        </p>
      )}
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-md bg-teal-700 px-4 py-2 text-sm font-medium text-white"
        >
          {tr("Retry")}
        </button>
      )}
    </div>
  );
}

function PageUnavailable() {
  const { translateText: tr } = useLanguage();
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-2xl font-semibold text-slate-900 dark:text-white">
        {tr("This page is not available yet")}
      </h1>
      <p className="max-w-xl text-slate-600 dark:text-slate-300">
        {tr("We’re preparing this part of Verso Air. Please check back later.")}
      </p>
      <Link
        href="/"
        className="rounded-md bg-teal-700 px-4 py-2 text-sm font-medium text-white"
      >
        {tr("Return home")}
      </Link>
    </div>
  );
}

function VersoAIErrorFallback({ title }: { title: string }) {
  return (
    <div
      role="alert"
      className="mx-auto my-8 flex max-w-xl flex-col items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 p-6 text-center text-slate-900 dark:border-amber-700 dark:bg-slate-900 dark:text-white"
    >
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-sm text-slate-600 dark:text-slate-300">
        The rest of Verso Air is still available. You can retry or return to the homepage.
      </p>
      <div className="flex flex-wrap justify-center gap-3">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-md bg-teal-700 px-4 py-2 text-sm font-medium text-white"
        >
          Retry VersoAI
        </button>
        <Link
          href="/"
          className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 dark:border-slate-600 dark:text-slate-200"
        >
          Return home
        </Link>
      </div>
    </div>
  );
}

function MessengerErrorFallback() {
  const [dismissed, setDismissed] = useState(false);

  // The launcher is gone after a crash, so opening Messages again must say so instead of doing nothing.
  useEffect(() => {
    const show = () => setDismissed(false);
    window.addEventListener("messenger:open", show);
    return () => window.removeEventListener("messenger:open", show);
  }, []);

  if (dismissed) return null;
  return (
    <div
      role="alert"
      className="fixed bottom-24 right-4 z-[201] flex max-w-sm flex-col gap-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-slate-900 shadow-lg dark:border-amber-700 dark:bg-slate-900 dark:text-white"
    >
      <p className="font-semibold">Messages hit a problem.</p>
      <p className="text-slate-600 dark:text-slate-300">
        The rest of Verso Air is still available. Reload the page to open
        Messages again.
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-md bg-teal-700 px-3 py-1.5 font-medium text-white"
        >
          Reload
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          className="rounded-md border border-slate-300 px-3 py-1.5 font-medium text-slate-700 dark:border-slate-600 dark:text-slate-200"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}

function AppContent() {
  const [isLocationPanelOpen, setIsLocationPanelOpen] = useState(false);
  const [isMusicPortalOpen, setIsMusicPortalOpen] = useState(false);
  const [showQuickSignIn, setShowQuickSignIn] = useState(false);
  const { isLoading, isFadingOut } = useLoading();
  // The docked player is a fixed overlay, so space is reserved for it ONLY
  // while a track is loaded. Reserving it unconditionally left a permanent
  // ~68px dead strip at the bottom of every non-music page.
  const { currentTrack } = useAudio();
  const [currentPath] = useLocation();
  useRouteScrollRestoration(currentPath);
  const isFooterVisible = useFooterVisibility(currentPath);
  useEffect(() => {
    // Shared pages (profile, marketplace...) must not overwrite the portal we came from
    if (
      ["/music", "/stream", "/artist-portal", "/blog"].some((p) =>
        currentPath.startsWith(p),
      )
    ) {
      sessionStorage.setItem("last_portal_path", currentPath);
    }
  }, [currentPath]);
  const isHomePage = currentPath === "/" || currentPath === "";
  const normalizedPath = currentPath.replace(/\/+$/, "") || "/";
  const isVHeartzPage = [
    "/vheartz",
    "/vheatrz",
    "/artihuman-foundation",
    "/ong-culturelle",
    "/get-involved",
    "/partners",
    "/sponsorship",
  ].includes(normalizedPath);
  const isVersoAIPage = currentPath.replace(/\/+$/, "") === "/versoai";

  // Contextual page title — read by any header/navbar that needs a dynamic title
  const pageTitle = getPageTitle(currentPath);
  const documentTitle = getDocumentTitle(currentPath);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.title = `${documentTitle} — Verso Air`;
  }, [documentTitle]);

  const isContentNavPage = isContentNavPath(currentPath);
  // Musical Universe pages have their own dedicated chrome (MusicSidebar /
  // MusicMobileDock for /music/*, /stream, /streamer-portal, /arcade, /arena,
  // /beatmaker, /listener-portal, and internal Tabs for /artist-portal) — the
  // business site Navbar/amber-bar/BlogNavbar/footer would obstruct that
  // chrome, so suppress them here. Canonical list lives in @/lib/music-routes
  // so any new music-family route automatically inherits this behavior.
  const isMusicPage = MUSIC_ROUTE_PREFIXES.some(
    (prefix) => currentPath === prefix || currentPath.startsWith(`${prefix}/`),
  );
  const { user, logout } = useAuthContext();
  const { currentLang, translateText } = useLanguage();
  const isFr = currentLang === "fr";
  const [isAuthed, setIsAuthed] = useState<boolean>(() => {
    if (typeof window === "undefined") return Boolean(user);
    return (
      Boolean(user) ||
      Boolean(
        localStorage.getItem("auth_token") ||
        localStorage.getItem("authToken") ||
        localStorage.getItem("token") ||
        localStorage.getItem("artist_token") ||
        localStorage.getItem("geoadmin_session") ||
        localStorage.getItem("adminAccessTime"),
      ) ||
      (isContentNavPath(window.location.pathname) &&
        localStorage.getItem("blog_community_auth") === "true")
    );
  });

  useEffect(() => {
    const syncAuthState = () => {
      if (typeof window === "undefined") return;
      setIsAuthed(
        Boolean(user) ||
          Boolean(
            localStorage.getItem("auth_token") ||
            localStorage.getItem("authToken") ||
            localStorage.getItem("token") ||
            localStorage.getItem("artist_token") ||
            localStorage.getItem("geoadmin_session") ||
            localStorage.getItem("adminAccessTime"),
          ) ||
          (isContentNavPage &&
            localStorage.getItem("blog_community_auth") === "true"),
      );
    };

    syncAuthState();
    window.addEventListener("storage", syncAuthState);
    return () => window.removeEventListener("storage", syncAuthState);
  }, [user, isContentNavPage]);

  // BlogNavbar owns the stable navigation for blog/marketplace pages.
  // Keep ContentNav for the other content routes so the two nav systems never stack.
  const isVxppPage = isVxppRoute(currentPath);
  const isBlogOrMarketplace =
    currentPath === "/blog" || currentPath === "/marketplace";
  const isAuthPage = currentPath.startsWith("/auth");
  const isGeoAdminPage = currentPath.startsWith("/geo-admin");
  const isTranslationSensitivePage =
    isAuthPage || isGeoAdminPage || currentPath === "/apply";
  const isMessagesPage = currentPath === "/messages";
  const showAccountBlogNavbar =
    isAuthed &&
    !isVxppPage &&
    !isAuthPage &&
    !isMessagesPage &&
    !isMusicPage &&
    !currentPath.startsWith("/admin") &&
    !isGeoAdminPage;
  const showContentNav =
    isContentNavPage &&
    isAuthed &&
    !isVxppPage &&
    !isMessagesPage &&
    !isBlogOrMarketplace &&
    !showAccountBlogNavbar;
  // Immersive pages — hide navbar, footer (keep motto), bubble menu
  const isImmersivePage =
    currentPath === "/dashboard" ||
    currentPath === "/apply" ||
    currentPath === "/profile" ||
    isMessagesPage ||
    currentPath.startsWith("/user/") ||
    currentPath === "/inventory";
  // Track when loading just finished so we can apply page-enter animation
  const [pageEnter, setPageEnter] = useState(false);
  const wasLoading = useRef(false);

  useEffect(() => {
    if (isLoading && !isFadingOut) {
      wasLoading.current = true;
    }
    if (!isLoading && wasLoading.current) {
      wasLoading.current = false;
      setPageEnter(true);
      const t = setTimeout(() => setPageEnter(false), 500);
      return () => clearTimeout(t);
    }
  }, [isLoading, isFadingOut]);

  // Initialize GTM and track page views
  useEffect(() => {
    initializeGTMSession();
    trackPageView(currentPath);
  }, [currentPath]);

  // Listen for marketplace modal open/close to hide BlogNavbar
  const [marketplaceModalOpen, setMarketplaceModalOpen] = useState(false);
  useEffect(() => {
    const handler = (e: Event) => {
      const open = Boolean((e as CustomEvent).detail?.open);
      setMarketplaceModalOpen(open);
    };
    window.addEventListener("marketplace-modal", handler);
    return () => window.removeEventListener("marketplace-modal", handler);
  }, []);

  // Listen for VersoAI fullscreen to hide the fixed header
  const [versoaiFullscreen, setVersoaiFullscreen] = useState(false);
  useEffect(() => {
    const handler = (e: Event) => {
      const fs = Boolean((e as CustomEvent).detail?.fullscreen);
      setVersoaiFullscreen(fs);
    };
    window.addEventListener("versoai-fullscreen", handler);
    return () => window.removeEventListener("versoai-fullscreen", handler);
  }, []);

  const showFixedHeaderBlock =
    !isVxppPage &&
    !isMusicPage &&
    !currentPath.startsWith("/community") &&
    !currentPath.startsWith("/profile") &&
    !currentPath.startsWith("/user/") &&
    !currentPath.startsWith("/dashboard") &&
    !currentPath.startsWith("/admin") &&
    !isImmersivePage;

  const marketBannerPinned = useMarketBannerPinned();
  const pinMarketBanner = showFixedHeaderBlock && marketBannerPinned;

  return (
    <div className="min-h-screen flex flex-col">
      {/* Inside the sticky header block the unavailable-market notice stays pinned on scroll. */}
      {!pinMarketBanner && <GeoAdminMarketStatusBanner />}
      {!showFixedHeaderBlock &&
        !isVxppPage &&
        !isImmersivePage &&
        !currentPath.startsWith("/artist-portal") && (
        <div className="fixed bottom-20 right-3 z-40 lg:bottom-4 lg:right-4">
          <ThemeToggle
            className="h-10 w-10 border border-slate-300 bg-white/95 text-slate-700 shadow-md dark:border-slate-600 dark:bg-slate-800/95 dark:text-slate-100"
            iconClassName="h-5 w-5"
          />
        </div>
      )}
      {/* Removed the extra top promo banner to avoid covering the logo/header on localhost. */}
      {/* ── Fixed Header Block: amber top bar (conditional) + scrolling ticker (conditional) ──
          Hidden on: Music pages, Blog, Community, Profile, Dashboard, Immersive pages
          Shown on: Business/Commerce pages (Commerce, Hotellerie, Batiment, Automobile, Finance, etc.) */}
      {showFixedHeaderBlock && (
          <div
          aria-hidden={isFooterVisible}
          className={`sticky top-0 left-0 right-0 z-[60] flex flex-col ${
            isFooterVisible ? "invisible pointer-events-none" : ""
          }`}
          style={{ overflow: "visible" }}
        >
            {pinMarketBanner && <GeoAdminMarketStatusBanner />}
            {/* Top Utility Bar */}
            <div
              data-testid="top-utility-bar"
              className="bg-gradient-to-r from-amber-700 via-amber-800 to-amber-700 text-white h-8 sm:h-7 px-1.5 sm:px-3 flex items-center border-b border-amber-950/25 shadow-[inset_0_-1px_0_rgba(255,255,255,0.08)]"
            >
              <div
                className="topbar-nowrap max-w-7xl mx-auto w-full min-w-0 flex flex-nowrap items-center justify-between gap-1 sm:gap-2 md:grid md:grid-cols-[1fr_auto_1fr] md:gap-3 text-[10px]"
                style={{ overflow: "visible" }}
              >
                {/* Left: Platform label — Blinking BIP pill on mobile, full title on larger screens */}
                <div className="flex items-center min-w-0 shrink-0 sm:shrink">
                  <span
                    data-testid="topbar-bip-badge"
                    className="sm:hidden inline-flex items-center gap-1 rounded-full bg-amber-950/35 border border-amber-300/35 px-1.5 py-0.5 text-[9px] font-bold tracking-wider uppercase text-amber-50 shrink-0 notranslate"
                    translate="no"
                  >
                    <span className="relative flex h-1.5 w-1.5 shrink-0" aria-hidden="true">
                      <span className="animate-ping motion-reduce:animate-none absolute inline-flex h-full w-full rounded-full bg-amber-300 opacity-75" />
                      <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-amber-200" />
                    </span>
                    <span className="animate-bip-blink motion-reduce:animate-none">BIP</span>
                  </span>
                  <span
                    className="hidden sm:inline-block font-medium truncate min-w-0 text-left notranslate"
                    translate="no"
                  >
                    <span className="hidden md:inline notranslate" translate="no">
                      {pageTitle === "Verso Air"
                        ? "Verso Air"
                        : isFr
                          ? pageTitle === "Verso Air Business" ||
                            pageTitle === "Community Hub"
                            ? pageTitle
                            : `Plateforme ${pageTitle}`
                          : pageTitle}
                      {pageTitle === "Verso Air" && (
                        <>
                          <sup className="ml-0.5 relative -top-0.5 text-[7px] leading-none">™</sup>
                          <span className="mx-1">
                            {translateText("Business Intelligence Platform")}
                          </span>
                        </>
                      )}
                    </span>
                    <span
                      className="sm:inline md:hidden notranslate"
                      translate="no"
                    >
                      {pageTitle === "Verso Air"
                        ? translateText("Business Intelligence Platform")
                        : pageTitle.substring(0, 3)}
                    </span>
                  </span>
                </div>

                {/* Center: Country & Language pill */}
                <div
                  className="min-w-0 flex items-center justify-center"
                  style={{ overflow: "visible" }}
                >
                  <CountryDropdown />
                </div>

                {/* Right: Compact utility actions */}
                <div className="flex items-center justify-end gap-1 sm:gap-1.5 shrink-0">
                  <Link
                    href="/vxpp"
                    data-testid="topbar-vxpp-btn"
                    aria-label="Open vxpp (VersoAirApp)"
                    title="Open vxpp — VersoAirApp"
                    className="inline-flex items-center justify-center gap-1 h-5 min-[260px]:h-6 md:h-5 rounded-full bg-amber-950/55 hover:bg-amber-950/80 border border-amber-200/45 px-2 text-[9px] sm:text-[10px] font-extrabold tracking-tight text-amber-50 transition-colors shrink-0 whitespace-nowrap notranslate"
                    translate="no"
                  >
                    vxpp
                  </Link>
                  <button
                    onClick={() => setIsMusicPortalOpen(!isMusicPortalOpen)}
                    aria-label="Open Verso Air Music Portal"
                    title="Verso Air Music Portal"
                    className="mobile-compact-btn inline-flex items-center justify-center gap-1 h-5 w-5 min-[260px]:h-6 min-[260px]:w-6 md:h-5 md:w-auto rounded-full bg-white/10 hover:bg-white/20 px-0 md:px-2 text-white hover:text-amber-100 transition-colors shrink-0"
                  >
                    <span className="leading-none">🎵</span>
                    <span className="hidden md:inline notranslate whitespace-nowrap">
                      Verso Air
                    </span>
                  </button>
                  <button
                    onClick={() => setIsLocationPanelOpen(!isLocationPanelOpen)}
                    aria-label="Open GPS Services"
                    title="GPS Services"
                    className="mobile-compact-btn inline-flex items-center justify-center gap-1 h-5 w-5 min-[260px]:h-6 min-[260px]:w-6 md:h-5 md:w-auto rounded-full bg-white/10 hover:bg-white/20 px-0 md:px-2 text-white hover:text-amber-100 transition-colors shrink-0"
                  >
                    <span className="leading-none">📍</span>
                    <span className="hidden md:inline whitespace-nowrap">
                      GPS Services
                    </span>
                  </button>
                  <ThemeToggle
                    className="mobile-compact-btn h-5 w-5 min-[260px]:h-6 min-[260px]:w-6 md:h-5 md:w-5 p-0.5 min-[260px]:p-1 bg-white/10 hover:bg-white/20 shrink-0"
                    iconClassName="h-3 w-3 min-[260px]:h-3.5 min-[260px]:w-3.5 md:h-3 md:w-3"
                  />
                </div>
              </div>
            </div>

            {/* Scrolling ticker — visible on standard pages only (not music, immersive, blog, marketplace) */}
            {!isMusicPage &&
              !isImmersivePage &&
              !versoaiFullscreen &&
              currentPath !== "/blog" &&
              currentPath !== "/marketplace" &&
              !isContentNavPage && (
                <div className="bg-primary text-white py-1.5 md:py-2 text-xs md:text-sm overflow-hidden transition-all duration-300 ease-in-out">
                  <div className="animate-scroll-continuous flex">
                    {[...Array(4)].map((_, i) => (
                      <div key={i} className="flex flex-shrink-0">
                        <span
                          className="notranslate flex-shrink-0 px-4 md:px-8"
                          translate="no"
                        >
                          {translateText(
                            "Welcome to VERSO AIR™ — Business Intelligence",
                          )}
                        </span>
                        <span
                          className="notranslate flex-shrink-0 px-4 md:px-8"
                          translate="no"
                        >
                          {translateText("Analyze • Optimize • Visualize • Grow")}
                        </span>
                        <span className="hidden sm:inline-flex flex-shrink-0 px-4 md:px-8">
                          {translateText(
                            "8 planned sectors • Listings after verification • Toronto",
                          )}
                        </span>
                        <span className="hidden md:inline-flex flex-shrink-0 px-8">
                          {translateText(
                            "Commerce • Hospitality • Construction • Automotive • Finance • Entertainment",
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
          </div>
        )}
      {currentPath.startsWith("/artist-portal") && (
        <Suspense fallback={null}>
          <TopNav />
        </Suspense>
      )}
      {showAccountBlogNavbar && (
        <Suspense fallback={null}>
          <BlogNavbar
            isAuthenticated={isAuthed}
            userName={
              user?.name ||
              user?.displayName ||
              user?.username ||
              user?.email?.split("@")[0]
            }
            onLogout={logout}
          />
        </Suspense>
      )}
      {/* ── Music Universe Navbar — sits below the amber bar ── */}

      <Suspense fallback={null}>
        <PullToRefresh />
      </Suspense>
      {showContentNav && !showAccountBlogNavbar && (
        <Suspense fallback={null}>
          <ContentNav />
        </Suspense>
      )}
      {/* Main Navbar — desktop/tablet only (md+); MobileMenuBubble handles nav on phones
           (still hidden on auth/content-nav/music/immersive pages as before) */}
      {!isAuthed &&
        !isVxppPage &&
        !isAuthPage &&
        !showContentNav &&
        !isBlogOrMarketplace &&
        !isMusicPage &&
        !isImmersivePage && (
          <div
            className={`hidden md:block transition-opacity duration-300 ${
              isLoading && !isFadingOut
                ? "opacity-0 pointer-events-none"
                : "opacity-100"
            }`}
          >
            <Navbar
              onLocationPanelToggle={() =>
                setIsLocationPanelOpen((prev) => !prev)
              }
              isLocationPanelOpen={isLocationPanelOpen}
            />
          </div>
        )}

      {/* Side Panels */}
      <Suspense fallback={null}>
        <LocationPanel
          isOpen={isLocationPanelOpen}
          onClose={() => setIsLocationPanelOpen(false)}
        />
      </Suspense>
      <Suspense fallback={null}>
        <MusicPortal
          isOpen={isMusicPortalOpen}
          onClose={() => setIsMusicPortalOpen(false)}
        />
      </Suspense>

      {/* Loading */}
      <LoadingOverlay />

      {/* Main Router */}
      <main
        translate={isTranslationSensitivePage ? "no" : undefined}
        className={`flex-1 ${isMessagesPage ? "h-[100dvh] min-h-0 overflow-hidden" : "min-h-screen"} transition-opacity duration-300 ${
          isLoading && !isFadingOut
            ? "opacity-0 pointer-events-none"
            : "opacity-100"
        } ${pageEnter ? "page-enter" : ""} ${showContentNav ? "pb-[80px]" : ""} ${!isMusicPage && currentTrack ? "pb-[68px]" : ""} ${isTranslationSensitivePage ? "notranslate" : ""}`}
        style={{ overflowX: isMessagesPage ? "hidden" : "clip" }}
      >
        <ErrorBoundary>
          <Suspense fallback={<PageLoader />}>
            {isVxppPage ? (
              <VxppShell fullBleed={isMessagesPage}>
                <Router />
              </VxppShell>
            ) : (
              <Router />
            )}
          </Suspense>
        </ErrorBoundary>
      </main>

      {/* Bottom Sections — home page only */}
      {isHomePage && (
        <Suspense fallback={null}>
          <div>
            <TestimonialsFloating />
            <TeamSection />
          </div>
        </Suspense>
      )}
      {/* Footer — hide on music, vxpp, and immersive pages */}
      {!isMusicPage && !isVxppPage && !isImmersivePage && !isMessagesPage && (
        <div>
          {isVHeartzPage ? <VHeartzFooter /> : <Footer />}
        </div>
      )}
      {isImmersivePage && !isVxppPage && !isMessagesPage && (
        <div className="bg-gray-950 py-6 text-center">
          <p
            className="text-[11px] sm:text-xs tracking-[0.35em] uppercase text-transparent bg-clip-text bg-gradient-to-r from-amber-400 via-white to-amber-400 font-light select-none notranslate"
            style={{
              fontFamily: "'Caveat', cursive",
              fontSize: "clamp(0.85rem, 2vw, 1.1rem)",
              letterSpacing: "0.4em",
            }}
          >
            Straight to the point
          </p>
        </div>
      )}

      {/* Brief "Report an issue" reminder — once per session, never on focused pages. */}
      <ErrorBoundary fallback={<></>}>
        <ReportIssueNudge
          path={currentPath}
          raised={
            isVxppPage ||
            showContentNav ||
            showAccountBlogNavbar ||
            isBlogOrMarketplace ||
            Boolean(currentTrack)
          }
        />
      </ErrorBoundary>

      {/* Mobile Menu Bubble — hide whenever a dedicated account/content/vxpp nav is active. */}
      {!isImmersivePage &&
        !isVxppPage &&
        !isMusicPage &&
        !isBlogOrMarketplace &&
        !showAccountBlogNavbar &&
        !isGeoAdminPage && (
          <Suspense fallback={null}>
            <MobileMenuBubble />
          </Suspense>
        )}

      {/* Messenger panel remains globally mounted so pages can open it via
          `messenger:open`, but the floating purple launcher button is hidden
          to avoid UI overlap on mobile. It has its own boundary so a crash in
          it cannot blank the whole site. */}
      {!isImmersivePage && (
        <ErrorBoundary fallback={<MessengerErrorFallback />}>
          <Suspense fallback={null}>
            <MessengerLauncher hidden />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Global VersoAI Assistant (Talk & Chat) */}
      {isVersoAIPage && (
        <ErrorBoundary
          fallback={
            <VersoAIErrorFallback
              title="The VersoAI assistant is temporarily unavailable."
            />
          }
        >
          <Suspense fallback={null}>
            <VersoAIChat />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Notification bell — fixed top-right, visible on all non-auth pages.
          Dropped below the bar on /blog & /marketplace since BlogNavbar has
          its own auth/Sign-Out controls anchored in that same corner. */}
      {/* Quick Sign In Modal — global shortcut */}
      <QuickSignIn
        open={showQuickSignIn}
        onClose={() => setShowQuickSignIn(false)}
        onSuccess={() => window.location.reload()}
      />
    </div>
  );
}

function App() {
  return (
    <>
      <style>{`
        html {
          scrollbar-gutter: stable;
        }
      `}</style>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <CountryProvider>
            <LanguageProvider>
              <AuthProvider>
                <TooltipProvider>
                  <LoadingProvider>
                    <AudioProvider>
                      <NavigationProgress />
                      <CallProvider>
                        <AppContent />
                      </CallProvider>
                      {/* Global "Now Playing" bar — renders itself only when a
                          track is loaded. artist-portal.tsx depends on this. */}
                      <AudioPlayer />
                      <InactivityGuard />
                      <Toaster />
                    </AudioProvider>
                  </LoadingProvider>
                </TooltipProvider>
              </AuthProvider>
            </LanguageProvider>
          </CountryProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </>
  );
}

export default App;

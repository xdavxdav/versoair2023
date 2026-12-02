import React, { useState, useCallback, useEffect } from "react";
import { motion } from "framer-motion";
import { useLocation } from "wouter";
import {
  getContinentAdjective,
  getContinentForCountry,
} from "@/utils/country-language";
import {
  staggerContainer,
  staggerItem,
  defaultViewport,
} from "@/lib/animations";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Search,
  MapPin,
  Megaphone,
  Monitor,
  Home as HomeIcon,
  Scale,
  Heart,
  Utensils,
  PawPrint,
  Wrench,
  Sofa,
  Shirt,
  Radio,
  Wheat,
  Users,
  HelpCircle,
  Sparkles,
  Briefcase,
  Building2,
  Plane,
  ArrowRight,
  Globe,
  Loader2,
  Database,
  Star,
  Phone,
  Tag,
  Building,
  X,
  ExternalLink,
  ChevronRight,
  ChevronLeft,
  Filter,
  Calendar,
  AlertCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { BusinessStatusBadges } from "@/components/BusinessStatusBadges";
import { parseClaimed } from "@/lib/business-status";
import { AnimatePresence } from "framer-motion";
import { AuthHelper } from "@/components/AuthHelper";
import { useCountry } from "@/contexts/CountryContext";
import { CityFilter } from "@/components/CityFilter";
import { useLanguage } from "@/components/LanguageSwitcher";
import { useTranslate } from "@/hooks/use-translate";
import { SeoHead } from "@/components/seo/SeoHead";

const API_BASE_URL = "";
const configuredDirectoryCountryCode =
  import.meta.env.VITE_DIRECTORY_COUNTRY_CODE?.trim().toUpperCase() || "CA";
const DEFAULT_DIRECTORY_COUNTRY_CODE = /^[A-Z]{2}$/.test(
  configuredDirectoryCountryCode,
)
  ? configuredDirectoryCountryCode
  : "CA";
const DEFAULT_DIRECTORY_MARKET_LABEL =
  import.meta.env.VITE_DIRECTORY_MARKET_LABEL?.trim() || "Toronto, Canada";

function marketLabelFor(countryCode: string, language = "en"): string {
  if (countryCode === DEFAULT_DIRECTORY_COUNTRY_CODE) {
    return DEFAULT_DIRECTORY_MARKET_LABEL;
  }
  try {
    return (
      new Intl.DisplayNames([language], { type: "region" }).of(countryCode) ??
      countryCode
    );
  } catch {
    return countryCode;
  }
}

interface Business {
  id: string;
  title: string;
  description: string;
  category: string;
  location: string;
  address: string;
  phone: string;
  email: string;
  rating: number;
  reviews: number;
  tags: string[];
  latitude?: number;
  longitude?: number;
  created_at?: string;
  revenue?: number;
  employees?: number;
  status?: "active" | "inactive" | "popular" | "verified" | "premium";
  is_verified?: boolean;
  is_claimed?: boolean;
  specialization?: string[];
  years_experience?: number;
}

const categories = [
  {
    id: "communication",
    title: "Communication & Publicité",
    description:
      "Agences de communication, médias, imprimeries, événementiel et cadeaux d'entreprise.",
    icon: Megaphone,
    color: "from-orange-500 to-amber-500",
    bgColor: "bg-orange-50",
    links: [
      {
        label: "Agences de Communication",
        categoryId: "communication-agencies",
      },
      { label: "Imprimeries", categoryId: "publishing-houses" },
    ],
  },
  {
    id: "it-internet",
    title: "IT & Internet",
    description:
      "Services informatiques, développement web, hébergement cloud et solutions digitales.",
    icon: Monitor,
    color: "from-cyan-500 to-blue-500",
    bgColor: "bg-cyan-50",
    links: [
      { label: "Cybercafés", categoryId: "internet-cafes" },
      { label: "Hébergement Cloud", categoryId: "cloud-hosting-data-centers" },
    ],
  },
  {
    id: "immobilier",
    title: "Immobilier",
    description: "Agences immobilières, promoteurs et gestion de propriétés.",
    icon: HomeIcon,
    color: "from-amber-500 to-green-500",
    bgColor: "bg-amber-50",
    links: [
      { label: "Agences Immobilières", categoryId: "real-estate-agencies" },
      { label: "Promoteurs", categoryId: "real-estate-developers" },
    ],
  },
  {
    id: "conseil-juridique",
    title: "Conseil, Audit & Juridique",
    description:
      "Experts-comptables, avocats, notaires et services de conseil aux entreprises.",
    icon: Scale,
    color: "from-indigo-500 to-violet-500",
    bgColor: "bg-indigo-50",
    links: [
      { label: "Audit & Consulting", categoryId: "audit-consulting" },
      { label: "Experts-Comptables", categoryId: "chartered-accountants" },
    ],
  },
  {
    id: "sante",
    title: "Santé",
    description:
      "Médecins, cliniques, hôpitaux, pharmacies et laboratoires d'analyses.",
    icon: Heart,
    color: "from-rose-500 to-pink-500",
    bgColor: "bg-rose-50",
    links: [
      { label: "Médecins Spécialistes", categoryId: "doctors-specialists" },
      { label: "Hôpitaux & Cliniques", categoryId: "hospitals-clinics" },
    ],
  },
  {
    id: "alimentation",
    title: "Alimentation & Restauration",
    description:
      "Restaurants, traiteurs, commerces alimentaires et services culinaires.",
    icon: Utensils,
    color: "from-red-500 to-orange-500",
    bgColor: "bg-red-50",
    links: [
      { label: "Poissonneries", categoryId: "fishmongers" },
      { label: "Traiteurs", categoryId: "caterers" },
    ],
  },
  {
    id: "animaux",
    title: "Animaux",
    description: "Vétérinaires, animaleries, toilettage et soins pour animaux.",
    icon: PawPrint,
    color: "from-amber-500 to-yellow-500",
    bgColor: "bg-amber-50",
    links: [
      { label: "Pharmacies Vétérinaires", categoryId: "veterinary-pharmacies" },
      { label: "Vétérinaires", categoryId: "veterinarians" },
    ],
  },
  {
    id: "artisans",
    title: "Artisans",
    description: "Plombiers, électriciens, menuisiers et artisans qualifiés.",
    icon: Wrench,
    color: "from-slate-500 to-gray-500",
    bgColor: "bg-slate-50",
    links: [
      { label: "Plombiers", categoryId: "plumbers" },
      { label: "Vitriers", categoryId: "glass-glazing" },
    ],
  },
  {
    id: "maison-deco",
    title: "Maison & Décoration",
    description: "Mobilier, décoration intérieure, électroménager et design.",
    icon: Sofa,
    color: "from-teal-500 to-amber-500",
    bgColor: "bg-teal-50",
    links: [
      { label: "Meubles", categoryId: "furniture-stores" },
      { label: "Galeries d'Art", categoryId: "art-galleries" },
    ],
  },
  {
    id: "mode-textile",
    title: "Mode & Textile",
    description: "Vêtements, tissus, accessoires et créateurs de mode.",
    icon: Shirt,
    color: "from-fuchsia-500 to-pink-500",
    bgColor: "bg-fuchsia-50",
    links: [
      { label: "Tissus & Textiles", categoryId: "fabrics-textiles" },
      { label: "Prêt-à-Porter", categoryId: "ready-to-wear-clothing" },
    ],
  },
  {
    id: "telecom",
    title: "Télécommunications",
    description:
      "Opérateurs téléphoniques, fournisseurs internet et équipements réseau.",
    icon: Radio,
    color: "from-blue-500 to-indigo-500",
    bgColor: "bg-blue-50",
    links: [
      { label: "Opérateurs Téléphoniques", categoryId: "telephone-operators" },
      { label: "Réseaux Telecom", categoryId: "voip-services" },
    ],
  },
  {
    id: "agroalimentaire",
    title: "Agroalimentaire",
    description:
      "Agriculture, élevage, transformation alimentaire et agribusiness.",
    icon: Wheat,
    color: "from-lime-500 to-green-500",
    bgColor: "bg-lime-50",
    links: [
      { label: "Abattoirs", categoryId: "slaughterhouses-meat-processing" },
      { label: "Produits Agrochimiques", categoryId: "agrochemicals" },
    ],
  },
  {
    id: "administrations",
    title: "Administrations",
    description:
      "Services publics, ambassades, consulats et institutions gouvernementales.",
    icon: Building2,
    color: "from-sky-500 to-blue-500",
    bgColor: "bg-sky-50",
    links: [
      { label: "Ambassades & Consulats", categoryId: "embassies-consulates" },
      { label: "Associations", categoryId: "associations-ngos" },
    ],
  },
  {
    id: "associations",
    title: "Associations Professionnelles",
    description: "Syndicats, fédérations et organisations professionnelles.",
    icon: Users,
    color: "from-violet-500 to-purple-500",
    bgColor: "bg-violet-50",
    links: [
      { label: "Confédérations", categoryId: "confederations" },
      {
        label: "Ordres Professionnels",
        categoryId: "professional-regulatory-bodies",
      },
    ],
  },
  {
    id: "bien-etre",
    title: "Bien-être & Beauté",
    description: "Spas, salons de beauté, coiffeurs et soins esthétiques.",
    icon: Sparkles,
    color: "from-pink-500 to-rose-500",
    bgColor: "bg-pink-50",
    links: [
      { label: "Salons de Beauté", categoryId: "beauty-aesthetic-salons" },
      { label: "Spas & Saunas", categoryId: "spas-saunas" },
    ],
  },
  {
    id: "emploi",
    title: "Emploi & RH",
    description:
      "Cabinets de recrutement, agences d'intérim et formation professionnelle.",
    icon: Briefcase,
    color: "from-amber-500 to-teal-500",
    bgColor: "bg-amber-50",
    links: [
      { label: "Agences de Recrutement", categoryId: "recruitment-agencies" },
      { label: "Formation", categoryId: "training-centers" },
    ],
  },
  {
    id: "autres",
    title: "Autres Services",
    description: "Services divers et spécialisés.",
    icon: HelpCircle,
    color: "from-gray-500 to-slate-500",
    bgColor: "bg-gray-50",
    links: [
      {
        label: "Lieux de Culte",
        categoryId: "religious-institutions-places-of-worship",
      },
      { label: "Moteurs Marins", categoryId: "marine-engines" },
    ],
  },
];

// Map each UI sector card → explicit subcategory IDs from the database.
// This is needed because the DB parent categories (1-9) have mismatched
// subcategories scattered across them. We list ALL matching subcategory IDs
// regardless of which DB parent they sit under.
const CATEGORY_TO_IDS: Record<string, number[]> = {
  // Communication & Publicité — parent 1 has comm subs
  communication: [191, 192, 193, 194, 195, 196, 197, 198, 199],
  // IT & Internet — parent 6 (224-230) + parent 7 (226 Cloud, 408 Cybercafés)
  "it-internet": [224, 225, 226, 227, 228, 229, 230, 408],
  // Immobilier — parent 7 (231-235) + parent 3 scattered (409, 455)
  immobilier: [231, 232, 233, 234, 235, 409, 455],
  // Conseil, Audit & Juridique — parent 8 (236-240) + parent 4 (456)
  "conseil-juridique": [236, 237, 238, 239, 240, 456],
  // Santé — parent 10 (246-252) + parent 8 scattered (411, 413, 452)
  sante: [246, 247, 248, 249, 250, 251, 252, 411, 413, 452],
  // Alimentation & Restauration — parent 12 (258-263) + parent 1 scattered (412)
  alimentation: [258, 259, 260, 261, 262, 263, 412],
  // Animaux — parent 13 (264-268)
  animaux: [264, 265, 266, 267, 268],
  // Artisans — parent 14 (269-274) + parent 3 scattered (414)
  artisans: [269, 270, 271, 272, 273, 274, 414],
  // Maison & Décoration — parent 15 (275-279) + parent 1 scattered (415)
  "maison-deco": [275, 276, 277, 278, 279, 415],
  // Mode & Textile — parent 16 (280-284) + parent 1 scattered (416)
  "mode-textile": [280, 281, 282, 283, 284, 416],
  // Télécommunications — parent 17 (285-289) + parent 7 scattered (417)
  telecom: [285, 286, 287, 288, 289, 417],
  // Agroalimentaire — parent 18 (290-294) + parent 1 scattered (418)
  agroalimentaire: [290, 291, 292, 293, 294, 418],
  // Administrations — parent 11 (253-257) + parent 9 scattered (419)
  administrations: [253, 254, 255, 256, 257, 419],
  // Associations Professionnelles — parent 19 (295-298)
  associations: [295, 296, 297, 298],
  // Bien-être & Beauté — parent 20 (299-302) + parent 1 scattered (420)
  "bien-etre": [299, 300, 301, 302, 420],
  // Emploi & RH — parent 21 (303-306) + parent 9 scattered (421)
  emploi: [303, 304, 305, 306, 421],
  // Autres Services — parent 32 (351-353)
  autres: [351, 352, 353],
};

// Map subcategory slugs → numeric category ID(s) in the database.
// When a slug maps to multiple IDs (e.g. scattered duplicates across parents),
// we list them all so the query returns the union.
const SUBCATEGORY_SLUG_TO_ID: Record<string, number> = {
  "communication-agencies": 191,
  "publishing-houses": 197,
  "internet-cafes": 225,
  "cloud-hosting-data-centers": 226,
  "real-estate-agencies": 231,
  "real-estate-developers": 232,
  "audit-consulting": 236,
  "chartered-accountants": 237,
  "doctors-specialists": 247,
  "hospitals-clinics": 246,
  fishmongers: 261,
  caterers: 259,
  "veterinary-pharmacies": 265,
  veterinarians: 264,
  plumbers: 269,
  "glass-glazing": 272,
  "furniture-stores": 275,
  "art-galleries": 278,
  "fabrics-textiles": 282,
  "ready-to-wear-clothing": 280,
  "telephone-operators": 285,
  "voip-services": 287,
  "slaughterhouses-meat-processing": 291,
  agrochemicals: 292,
  "embassies-consulates": 255,
  "associations-ngos": 256,
  confederations: 295,
  "professional-regulatory-bodies": 296,
  "beauty-aesthetic-salons": 299,
  "spas-saunas": 300,
  "recruitment-agencies": 303,
  "training-centers": 316,
  "religious-institutions-places-of-worship": 351,
  "marine-engines": 352,
};

// Some subcategory slugs map to multiple DB IDs (scattered duplicates)
const SUBCATEGORY_SLUG_TO_IDS: Record<string, number[]> = {
  "real-estate-agencies": [231, 409, 455],
  "doctors-specialists": [247, 411, 452],
  plumbers: [269, 414],
};

async function searchBusinessesByCategory(params: {
  category?: string;
  subcategorySlug?: string;
  query?: string;
  location?: string;
  countryCode?: string;
  cityId?: string;
  page?: number;
  limit?: number;
}): Promise<{ data: Business[]; total: number; success: boolean }> {
  try {
    const page = params.page || 1;
    const limit = params.limit || 12;

    const queryParams = new URLSearchParams();
    queryParams.append("page", String(page));
    queryParams.append("limit", String(limit));
    if (params.query) queryParams.append("search", params.query);
    if (params.location) queryParams.append("location", params.location);
    if (params.countryCode)
      queryParams.append("countryCode", params.countryCode);
    if (params.cityId) queryParams.append("cityId", params.cityId);

    // 1) Specific subcategory slug → exact categoryId(s)
    if (
      params.subcategorySlug &&
      SUBCATEGORY_SLUG_TO_ID[params.subcategorySlug]
    ) {
      // Check if this slug maps to multiple scattered IDs
      if (SUBCATEGORY_SLUG_TO_IDS[params.subcategorySlug]) {
        queryParams.append(
          "categoryIds",
          SUBCATEGORY_SLUG_TO_IDS[params.subcategorySlug].join(","),
        );
      } else {
        queryParams.append(
          "categoryId",
          String(SUBCATEGORY_SLUG_TO_ID[params.subcategorySlug]),
        );
      }
    }
    // 2) Card category → explicit subcategory ID list
    else if (params.category && CATEGORY_TO_IDS[params.category]) {
      queryParams.append(
        "categoryIds",
        CATEGORY_TO_IDS[params.category].join(","),
      );
    }

    const response = await fetch(
      `${API_BASE_URL}/api/businesses?${queryParams.toString()}`,
    );

    if (!response.ok) throw new Error(`API error: ${response.status}`);

    const data = await response.json();
    const rows = Array.isArray(data.data) ? data.data : [];

    // Map API field names to the Business interface expected by the UI
    const mapped: Business[] = rows.map((row: any) => ({
      id: row.id,
      title: row.name || row.title || "Untitled",
      description: row.description || "",
      category: row.category_name || row.category || "",
      location:
        [row.location, row.city_name].filter(Boolean).join(", ") ||
        row.location ||
        "",
      address: row.address || "",
      phone: row.phone || "",
      email: row.email || "",
      rating: parseFloat(row.rating) || 0,
      reviews: row.reviews || 0,
      tags: Array.isArray(row.tags) ? row.tags : [],
      latitude: row.latitude ? parseFloat(row.latitude) : undefined,
      longitude: row.longitude ? parseFloat(row.longitude) : undefined,
      created_at: row.created_at,
      revenue: row.revenue,
      employees: row.employees,
      status: row.is_active
        ? row.is_advertiser
          ? "premium"
          : "active"
        : "inactive",
      is_verified: row.is_verified === true,
      is_claimed: parseClaimed(row.is_claimed),
      specialization: row.specialization,
      years_experience: row.years_experience,
    }));

    return {
      data: mapped,
      total: parseInt(data.pagination?.total) || mapped.length,
      success: true,
    };
  } catch (error) {
    console.error("Search failed:", error);
    return { data: [], total: 0, success: false };
  }
}

const CategoryCard = ({
  category,
  index,
  onCategoryClick,
  onSubcategoryClick,
}: {
  category: any;
  index: number;
  onCategoryClick: (category: any) => void;
  onSubcategoryClick: (
    subcategory: { label: string; categoryId: string },
    parentCategory: any,
  ) => void;
}) => {
  const Icon = category.icon;
  const tr = useTranslate();

  return (
    <motion.div
      initial={{ opacity: 0, y: 30 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay: index * 0.05 }}
      whileHover={{ y: -8, transition: { duration: 0.2 } }}
      onClick={() => onCategoryClick(category)}
      className="group cursor-pointer"
    >
      <div className="relative bg-white rounded-2xl p-6 shadow-sm hover:shadow-xl transition-all duration-300 border border-gray-100 overflow-hidden h-full">
        {/* Gradient accent on hover */}
        <div
          className={`absolute inset-0 bg-gradient-to-br ${category.color} opacity-0 group-hover:opacity-5 transition-opacity duration-300`}
        />

        {/* Real icon with gradient */}
        <div
          className={`w-14 h-14 rounded-xl ${category.bgColor} flex items-center justify-center mb-4 group-hover:scale-110 transition-transform duration-300`}
        >
          <div
            className={`w-7 h-7 bg-gradient-to-br ${category.color} rounded-lg flex items-center justify-center`}
          >
            <Icon className="w-4 h-4 text-slate-900" />
          </div>
        </div>

        <div>
          <h3 className="text-lg font-semibold text-gray-900 mb-2 group-hover:text-sky-700 transition-colors">
            {tr(category.title)}
          </h3>

          <p className="text-sm text-slate-700 mb-4 line-clamp-2">
            {tr(category.description)}
          </p>

          <div className="space-y-1.5">
            {category.links.map((link: any, i: number) => (
              <div
                key={i}
                className="flex items-center text-sm text-sky-700 hover:text-sky-700 transition-colors"
                onClick={(e) => {
                  e.stopPropagation();
                  onSubcategoryClick(link, category);
                }}
              >
                <ArrowRight className="w-3 h-3 mr-1.5 opacity-0 group-hover:opacity-100 transition-opacity" />
                <span className="hover:underline">{tr(link.label)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </motion.div>
  );
};

export default function BusinessesDirectory() {
  const [, setLocation] = useLocation();
  const [searchQuery, setSearchQuery] = useState(() => {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("search") ?? "";
  });
  const [locationQuery, setLocationQuery] = useState(() => {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("location") ?? "";
  });
  const { selectedCountry } = useCountry();
  const normalizedSelectedCountry = selectedCountry?.trim().toUpperCase();
  const DIRECTORY_COUNTRY_CODE = /^[A-Z]{2}$/.test(normalizedSelectedCountry)
    ? normalizedSelectedCountry
    : DEFAULT_DIRECTORY_COUNTRY_CODE;
  const { currentLang } = useLanguage();
  const tr = useTranslate();
  const DIRECTORY_MARKET_LABEL = marketLabelFor(
    DIRECTORY_COUNTRY_CODE,
    currentLang,
  );
  const countryDisplayName = (() => {
    try {
      return (
        new Intl.DisplayNames([currentLang], { type: "region" }).of(
          DIRECTORY_COUNTRY_CODE,
        ) ?? DIRECTORY_COUNTRY_CODE
      );
    } catch {
      return DIRECTORY_COUNTRY_CODE;
    }
  })();
  const continentAdj = getContinentAdjective(DIRECTORY_COUNTRY_CODE);
  const continentName = getContinentForCountry(DIRECTORY_COUNTRY_CODE);
  const [headingTop, headingBottom] = tr(
    `${continentAdj} Business|Directory`,
  ).split("|");
  const [selectedCategory, setSelectedCategory] = useState<
    (typeof categories)[0] | null
  >(null);
  const [selectedSubcategory, setSelectedSubcategory] = useState<{
    label: string;
    categoryId: string;
  } | null>(null);
  const [searchResults, setSearchResults] = useState<Business[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchMode, setSearchMode] = useState<"standard" | "ai">("standard");
  const [searchError, setSearchError] = useState<string | null>(null);
  const [aiIntent, setAiIntent] = useState<{
    sectorLabel?: string | null;
    location?: string | null;
  } | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalResults, setTotalResults] = useState(0);
  const [selectedCityId, setSelectedCityId] = useState("");
  const [selectedNeighbourhood, setSelectedNeighbourhood] = useState("");
  const [databaseConnected, setDatabaseConnected] = useState<boolean | null>(
    null,
  );

  useEffect(() => {
    setSelectedCityId("");
    setSelectedNeighbourhood("");
  }, [DIRECTORY_COUNTRY_CODE]);

  // Test database connection and ensure auth
  useEffect(() => {
    const checkConnection = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/api/status`);
        setDatabaseConnected(response.ok);
      } catch (error) {
        console.error("Database connection test failed:", error);
        setDatabaseConnected(false);
      }
    };
    checkConnection();
  }, []);

  const handleCategoryClick = useCallback(
    async (category: (typeof categories)[0]) => {
      setSelectedCategory(category);
      setSelectedSubcategory(null);
      setSearchQuery("");
      setLocationQuery("");
      setSearchMode("standard");
      setSearchError(null);
      setAiIntent(null);
      setCurrentPage(1);
      setIsSearching(true);
      setHasSearched(true);

      const result = await searchBusinessesByCategory({
        category: category.id,
        countryCode: DIRECTORY_COUNTRY_CODE,
        cityId: selectedCityId || undefined,
        limit: 12,
        page: 1,
      });

      if (result.success) {
        setSearchResults(result.data);
        setTotalResults(result.total);
      }
      setIsSearching(false);
    },
    [DIRECTORY_COUNTRY_CODE],
  );

  const handleSubcategoryClick = useCallback(
    async (
      subcategory: { label: string; categoryId: string },
      parentCategory: any,
    ) => {
      setSelectedCategory(parentCategory);
      setSelectedSubcategory(subcategory);
      setSearchQuery("");
      setLocationQuery("");
      setSearchMode("standard");
      setSearchError(null);
      setAiIntent(null);
      setCurrentPage(1);
      setIsSearching(true);
      setHasSearched(true);

      const result = await searchBusinessesByCategory({
        subcategorySlug: subcategory.categoryId,
        category: parentCategory.id,
        countryCode: DIRECTORY_COUNTRY_CODE,
        limit: 12,
        page: 1,
      });

      if (result.success) {
        setSearchResults(result.data);
        setTotalResults(result.total);
      }
      setIsSearching(false);
    },
    [DIRECTORY_COUNTRY_CODE],
  );

  const handleSearch = useCallback(
    async (page: number = 1) => {
      const combinedQuery = [searchQuery.trim(), locationQuery.trim()]
        .filter(Boolean)
        .join(" ");
      if (searchMode === "ai" && combinedQuery.length < 2) {
        setSearchError("Describe a service or business you are looking for.");
        setHasSearched(true);
        return;
      }

      setIsSearching(true);
      setCurrentPage(page);
      setSearchError(null);

      if (searchMode === "ai") {
        setSelectedCategory(null);
        setSelectedSubcategory(null);
        try {
          const response = await fetch(`${API_BASE_URL}/api/search/intent`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              query: combinedQuery,
              countryCode: DIRECTORY_COUNTRY_CODE,
              limit: 12,
            }),
          });
          let payload: any;
          try {
            payload = await response.json();
          } catch {
            throw new Error(
              response.ok
                ? "AI search returned an invalid response."
                : `AI search is unavailable (HTTP ${response.status}).`,
            );
          }
          if (!response.ok || !payload.success) {
            throw new Error(
              payload.error || `AI search failed (${response.status}).`,
            );
          }

          const businesses = payload.results.businesses as Array<{
            id: string | number;
            name: string;
            description: string;
            category: string;
            location: string;
            country: string;
            rating: number | null;
            reviewCount: number;
            phone: string | null;
            isVerified: boolean;
          }>;
          setSearchResults(
            businesses.map((business) => ({
              id: String(business.id),
              title: business.name,
              description: business.description,
              category: business.category,
              location: [business.location, business.country]
                .filter(Boolean)
                .join(", "),
              address: "",
              phone: business.phone || "",
              email: "",
              rating: business.rating || 0,
              reviews: business.reviewCount,
              tags: [business.category].filter(Boolean),
              status: business.isVerified ? "verified" : "active",
            })),
          );
          setTotalResults(payload.results.totalMatches);
          setAiIntent(payload.intent);
          setHasSearched(true);
        } catch (error) {
          console.error("AI directory search failed:", error);
          setSearchResults([]);
          setTotalResults(0);
          setSearchError(
            error instanceof Error
              ? error.message
              : "AI search is temporarily unavailable. Try standard search.",
          );
          setHasSearched(true);
        } finally {
          setIsSearching(false);
        }
        return;
      }

      setAiIntent(null);
      const result = await searchBusinessesByCategory({
        subcategorySlug: selectedSubcategory?.categoryId,
        category: selectedCategory?.id,
        query: searchQuery,
        location: selectedNeighbourhood || locationQuery,
        countryCode: DIRECTORY_COUNTRY_CODE,
        cityId: selectedCityId || undefined,
        page,
        limit: 12,
      });

      if (result.success) {
        setSearchResults(result.data);
        setTotalResults(result.total);
        setHasSearched(true);
      } else {
        setSearchResults([]);
        setTotalResults(0);
        setSearchError("Search is temporarily unavailable. Please try again.");
        setHasSearched(true);
      }
      setIsSearching(false);
    },
    [
      selectedCategory,
      selectedSubcategory,
      searchQuery,
      locationQuery,
      selectedCityId,
      selectedNeighbourhood,
      searchMode,
      DIRECTORY_COUNTRY_CODE,
    ],
  );

  // Keep standard search responsive; AI intent search runs on explicit submit.
  useEffect(() => {
    if (
      searchMode !== "standard" ||
      (!searchQuery && !locationQuery && !selectedCityId && !selectedNeighbourhood)
    )
      return;
    const timer = setTimeout(() => {
      handleSearch(1);
    }, 500);
    return () => clearTimeout(timer);
  }, [searchMode, searchQuery, locationQuery, handleSearch]);

  // Re-run an active search when the visitor switches country.
  const previousCountryRef = React.useRef(DIRECTORY_COUNTRY_CODE);
  useEffect(() => {
    if (previousCountryRef.current === DIRECTORY_COUNTRY_CODE) return;
    previousCountryRef.current = DIRECTORY_COUNTRY_CODE;
    if (hasSearched) handleSearch(1);
  }, [DIRECTORY_COUNTRY_CODE, hasSearched, handleSearch]);

  const clearSearch = () => {
    setSelectedCategory(null);
    setSelectedSubcategory(null);
    setSearchQuery("");
    setLocationQuery("");
    setSearchMode("standard");
    setSearchResults([]);
    setHasSearched(false);
    setCurrentPage(1);
    setSearchError(null);
    setAiIntent(null);
  };

  return (
    <div className="flex flex-col min-h-screen bg-gradient-to-b from-slate-50 to-white">
      <SeoHead
        title="Businesses Directory | VersoAir"
        description={`The Verso Air business directory is preparing its first market in ${DIRECTORY_MARKET_LABEL}. Listings and expansion depend on verified local availability.`}
        canonicalPath="/businesses-directory"
      />
      {/* Header */}
      <header className="bg-[#f3efe9] text-slate-900">
        <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between gap-3 h-16">
            <div className="flex min-w-0 items-center gap-3">
              <div className="w-10 h-10 shrink-0 bg-gradient-to-br from-sky-400 to-blue-600 rounded-xl flex items-center justify-center">
                <Globe className="w-5 h-5 text-white" />
              </div>
              <div className="min-w-0 truncate">
                <span className="text-lg sm:text-xl font-bold tracking-tight notranslate" translate="no">
                  Verso Air
                </span>
                <span className="hidden sm:inline text-sky-700 ml-2 text-sm font-medium">
                  {tr("Business Directory")}
                </span>
              </div>
            </div>

            {databaseConnected !== null && (
              <div
                role="status"
                aria-label={databaseConnected ? tr("Connected") : tr("Offline")}
                className={`flex shrink-0 items-center gap-2 px-3 py-1.5 sm:px-4 sm:py-2 rounded-full text-xs sm:text-sm font-medium ${
                  databaseConnected
                    ? "bg-green-50 text-green-700"
                    : "bg-red-50 text-red-700"
                }`}
              >
                <div
                  className={`w-2 h-2 rounded-full ${databaseConnected ? "bg-green-500 animate-pulse" : "bg-red-500"}`}
                />
                {databaseConnected ? tr("Connected") : tr("Offline")}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative bg-[#f3efe9] pt-10 sm:pt-16 pb-24 sm:pb-32 overflow-hidden">
        {/* Background decorations */}
        <div className="absolute inset-0 overflow-hidden">
          <div className="absolute top-20 left-10 w-72 h-72 bg-sky-500/10 rounded-full blur-3xl" />
          <div className="absolute bottom-0 right-10 w-96 h-96 bg-blue-500/10 rounded-full blur-3xl" />
          <div className="absolute top-40 right-1/4 w-2 h-2 bg-sky-400 rounded-full animate-pulse" />
          <div className="absolute top-60 left-1/3 w-1.5 h-1.5 bg-blue-400 rounded-full animate-pulse delay-300" />
          <div className="absolute bottom-20 left-1/4 w-2 h-2 bg-cyan-400 rounded-full animate-pulse delay-700" />
        </div>

        <div className="relative w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6 }}
          >
            <div className="inline-flex max-w-full items-center justify-center gap-2 bg-white/10 backdrop-blur-sm rounded-full px-4 py-2 mb-5 sm:mb-6">
              <Globe className="w-4 h-4 shrink-0 text-sky-700" />
              <span className="text-xs sm:text-sm text-slate-700 text-left">
                {tr("Planned first market: {market} ({continent})", {
                  market: DIRECTORY_MARKET_LABEL,
                  continent: tr(continentName),
                })}
              </span>
            </div>

            <h1 className="text-3xl min-[400px]:text-4xl sm:text-5xl lg:text-6xl font-bold text-slate-900 mb-4 break-words">
              {headingTop}
              <span className="block text-transparent bg-clip-text bg-gradient-to-r from-sky-800 to-blue-800 mt-1 sm:mt-2">
                {headingBottom}
              </span>
            </h1>

            <p className="text-base sm:text-lg text-slate-700 max-w-2xl mx-auto mb-4">
              {tr(
                "Listings appear only after local businesses meet our verification checks and the planned market is ready.",
              )}
            </p>
            <p className="text-xs sm:text-sm text-slate-700 max-w-2xl mx-auto mb-8 sm:mb-10">
              {tr(
                "The first planned market is {market}. Other markets will open only when local availability and listings are verified; expansion is region by region, not continent-wide or worldwide.",
                { market: DIRECTORY_MARKET_LABEL },
              )}
            </p>
          </motion.div>

          {/* Search Box */}
          <motion.div
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.2 }}
            className="max-w-4xl mx-auto"
          >
            <div className="bg-white rounded-2xl shadow-2xl shadow-black/20 p-2">
              <div className="flex flex-col md:flex-row gap-2">
                <div className="flex-1 relative min-w-0">
                  <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-700" />
                  <Input
                    type="text"
                    placeholder={
                      searchMode === "ai"
                        ? tr("Try: an emergency plumber near downtown Toronto")
                        : tr("Business name, service...")
                    }
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleSearch()}
                    className="pl-12 h-14 border-0 bg-gray-50 rounded-xl text-gray-900 placeholder:text-slate-700"
                  />
                </div>
                <CityFilter
                  countryCode={DIRECTORY_COUNTRY_CODE}
                  cityId={selectedCityId}
                  onCityChange={(nextId) => {
                    setSelectedCityId(nextId);
                    setSelectedNeighbourhood("");
                  }}
                  neighbourhood={selectedNeighbourhood}
                  onNeighbourhoodChange={(area) => {
                    setSelectedNeighbourhood(area);
                    if (area) setLocationQuery(area);
                  }}
                  allCitiesLabel={tr(`All cities (${countryDisplayName})`)}
                  allNeighbourhoodsLabel={tr("All areas")}
                  selectClassName="h-14 border-0 bg-gray-50 rounded-xl text-gray-900 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                  className="md:w-auto"
                />
                <div className="flex-1 relative min-w-0">
                  <MapPin className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-700" />
                  <Input
                    type="text"
                    placeholder={tr("City, region, or address...")}
                    value={locationQuery}
                    onChange={(e) => setLocationQuery(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleSearch()}
                    className="pl-12 h-14 border-0 bg-gray-50 rounded-xl text-gray-900 placeholder:text-slate-700"
                  />
                </div>
                <Button
                  onClick={() => handleSearch()}
                  disabled={isSearching}
                  className="h-14 px-5 bg-sky-700 hover:bg-sky-800 text-white w-full md:w-auto"
                >
                  {isSearching ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <Search className="w-5 h-5" />
                  )}
                  <span className="ml-2">{tr("Search")}</span>
                </Button>
              </div>
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 px-2 pt-3 pb-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={searchMode === "standard" ? "default" : "outline"}
                    onClick={() => setSearchMode("standard")}
                    aria-pressed={searchMode === "standard"}
                    className={
                      searchMode === "standard"
                        ? "bg-white text-slate-900"
                        : "text-slate-700"
                    }
                  >
                    <Search className="w-4 h-4 mr-1.5" />
                    {tr("Keyword search")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={searchMode === "ai" ? "default" : "outline"}
                    onClick={() => setSearchMode("ai")}
                    aria-pressed={searchMode === "ai"}
                    className={
                      searchMode === "ai"
                        ? "bg-indigo-700 text-white hover:bg-indigo-800"
                        : "text-indigo-700 dark:text-indigo-300"
                    }
                  >
                    <Sparkles className="w-4 h-4 mr-1.5" />
                    {tr("AI-assisted search")}
                  </Button>
                </div>
                <p className="text-xs text-slate-700 text-left md:text-right md:max-w-sm">
                  {tr(
                    "AI search interprets your request; results are verified businesses in the planned market only.",
                  )}
                </p>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* Categories Section or Search Results */}
      {!hasSearched ? (
        <section className="relative -mt-12 sm:-mt-16 pb-16 sm:pb-20">
          <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8">
            {/* Section Header */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5 }}
              className="bg-white rounded-2xl shadow-xl p-4 sm:p-8 mb-8 sm:mb-12"
            >
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                  <h2 className="text-2xl sm:text-3xl font-bold text-gray-900">
                    {tr("Browse by Category")}
                  </h2>
                  <p className="text-slate-700 mt-1">
                    {tr("Click on a category to explore businesses in that sector")}
                  </p>
                </div>
                <Button
                  onClick={() =>
                    setLocation(
                      "/contact?subject=Business%20directory%20listing%20eligibility%20review",
                    )
                  }
                  className="w-full sm:w-auto bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-slate-900 font-semibold px-6 py-6 rounded-xl shadow-lg shadow-amber-500/25 sm:whitespace-nowrap"
                >
                  {tr("Request Listing Review")}
                  <ArrowRight className="w-4 h-4 ml-2" />
                </Button>
              </div>
            </motion.div>

            {/* Categories Grid */}
            <motion.div
              variants={staggerContainer}
              initial="hidden"
              whileInView="visible"
              viewport={defaultViewport}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6"
            >
              {categories.map((category, index) => (
                <CategoryCard
                  key={category.id}
                  category={category}
                  index={index}
                  onCategoryClick={handleCategoryClick}
                  onSubcategoryClick={handleSubcategoryClick}
                />
              ))}
            </motion.div>
          </div>
        </section>
      ) : (
        // Search Results Section
        <section className="relative -mt-12 sm:-mt-16 pb-16 sm:pb-20">
          <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8">
            {/* Results Header */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="bg-white rounded-2xl shadow-xl p-4 sm:p-8 mb-8 sm:mb-12"
            >
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-3 mb-2">
                    {selectedCategory && (
                      <>
                        {React.createElement(selectedCategory.icon, {
                          className: "w-6 h-6 shrink-0 text-sky-600",
                        })}
                        <div className="min-w-0">
                          <h2 className="text-xl sm:text-3xl font-bold text-gray-900 break-words">
                            {selectedSubcategory
                              ? tr(selectedSubcategory.label)
                              : tr(selectedCategory.title)}
                          </h2>
                          {selectedSubcategory && (
                            <p className="text-sm text-slate-700">
                              {tr(selectedCategory.title)}
                            </p>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                  <p className="text-slate-700 mt-1">
                    {tr("Showing {shown} of {total} businesses", {
                      shown: searchResults.length,
                      total: totalResults.toLocaleString(),
                    })}
                  </p>
                  {searchMode === "ai" && aiIntent && (
                    <div className="mt-3 flex flex-wrap gap-2 text-xs">
                      {aiIntent.sectorLabel && (
                        <Badge variant="secondary">
                          {tr(aiIntent.sectorLabel)}
                        </Badge>
                      )}
                      {aiIntent.location && (
                        <Badge variant="secondary">
                          <MapPin className="w-3 h-3 mr-1" />
                          {aiIntent.location}
                        </Badge>
                      )}
                      <Badge className="bg-amber-100 text-amber-900">
                        {tr("Verified listings only")}
                      </Badge>
                    </div>
                  )}
                </div>
                <Button
                  onClick={clearSearch}
                  variant="outline"
                  className="w-full sm:w-auto border-gray-300"
                >
                  <X className="w-4 h-4 mr-2" />
                  {tr("Clear filters")}
                </Button>
              </div>
            </motion.div>

            {/* Loading State */}
            {isSearching ? (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-6">
                {[1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="bg-gray-200 rounded-xl h-64 animate-pulse"
                  />
                ))}
              </div>
            ) : searchError ? (
              <div
                role="alert"
                className="mx-auto max-w-2xl rounded-xl border border-amber-200 bg-amber-50 p-6 text-center text-amber-950"
              >
                <AlertCircle className="mx-auto mb-3 h-10 w-10 text-amber-800" />
                <p>{tr(searchError)}</p>
                {searchMode === "ai" && (
                  <Button
                    variant="outline"
                    onClick={() => setSearchMode("standard")}
                    className="mt-4"
                  >
                    {tr("Switch to keyword search")}
                  </Button>
                )}
              </div>
            ) : searchResults.length > 0 ? (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-6 mb-8">
                  <AnimatePresence>
                    {searchResults.map((business, index) => (
                      <motion.div
                        key={business.id}
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: index * 0.1 }}
                        onClick={() => setLocation(`/business/${business.id}`)}
                        className="bg-white rounded-xl shadow-lg hover:shadow-2xl transition-all border border-gray-100 overflow-hidden cursor-pointer group"
                      >
                        <div
                          className={`h-2 bg-gradient-to-r from-sky-700 to-blue-800`}
                        />
                        <div className="p-4 sm:p-6">
                          <div className="flex items-start justify-between gap-3 mb-4">
                            <div className="flex-1 min-w-0">
                              <h3 className="text-lg font-bold text-gray-900 group-hover:text-sky-700 transition-colors mb-2 line-clamp-2 break-words">
                                <span className="notranslate">{business.title}</span>
                              </h3>
                              <div className="flex items-start gap-2 text-gray-600 mb-2">
                                <MapPin className="w-4 h-4 mt-0.5 shrink-0" />
                                <span className="text-sm min-w-0 break-words">
                                  {business.location}
                                </span>
                              </div>
                              <BusinessStatusBadges
                                verified={business.is_verified}
                                claimed={business.is_claimed}
                                surface="light"
                              />
                            </div>
                            {business.rating && (
                              <div className="flex shrink-0 items-center gap-1 bg-amber-50 px-3 py-2 rounded-lg">
                                <Star className="w-4 h-4 fill-amber-400 text-amber-800" />
                                <span className="font-bold text-amber-900">
                                  {business.rating}
                                </span>
                              </div>
                            )}
                          </div>

                          <p className="text-gray-600 text-sm mb-4 line-clamp-2">
                            {business.description}
                          </p>

                          <div className="space-y-2 mb-4 text-sm">
                            {business.phone && (
                              <div className="flex items-center gap-2 text-gray-600">
                                <Phone className="w-4 h-4" />
                                <span>{business.phone}</span>
                              </div>
                            )}
                            {business.email && (
                              <div className="flex items-center gap-2 text-gray-600 min-w-0">
                                <span className="text-xs shrink-0">✉</span>
                                <span className="text-xs truncate">
                                  {business.email}
                                </span>
                              </div>
                            )}
                          </div>

                          {business.tags && business.tags.length > 0 && (
                            <div className="flex flex-wrap gap-1 mb-4">
                              {business.tags.slice(0, 3).map((tag, i) => (
                                <Badge
                                  key={i}
                                  variant="secondary"
                                  className="text-xs"
                                >
                                  {tag}
                                </Badge>
                              ))}
                            </div>
                          )}

                          <Button
                            onClick={(e) => {
                              e.stopPropagation();
                              setLocation(`/business/${business.id}`);
                            }}
                            className="w-full bg-gradient-to-r from-sky-700 to-blue-800 hover:from-sky-800 hover:to-blue-900 text-white"
                          >
                            <Phone className="w-4 h-4 mr-2" />
                            Contact
                          </Button>
                        </div>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                </div>

                {/* Pagination */}
                {searchMode === "standard" && totalResults > 12 && (
                  <div className="flex flex-wrap justify-center items-center gap-2">
                    <Button
                      variant="outline"
                      onClick={() => handleSearch(Math.max(1, currentPage - 1))}
                      disabled={currentPage === 1}
                    >
                      <ChevronLeft className="w-4 h-4 mr-1" />
                      {tr("Previous")}
                    </Button>
                    <span className="text-sm text-gray-600">
                      {tr("Page {page} of {pages}", {
                        page: currentPage,
                        pages: Math.ceil(totalResults / 12),
                      })}
                    </span>
                    <Button
                      variant="outline"
                      onClick={() => handleSearch(currentPage + 1)}
                      disabled={currentPage >= Math.ceil(totalResults / 12)}
                    >
                      {tr("Next")}
                      <ChevronRight className="w-4 h-4 ml-1" />
                    </Button>
                  </div>
                )}
              </>
            ) : (
              <div className="text-center py-12">
                <AlertCircle className="w-16 h-16 mx-auto text-slate-700 mb-4" />
                <h3 className="text-xl font-semibold text-gray-600 mb-2">
                  {tr("No Businesses Found")}
                </h3>
                <p className="text-slate-700 mb-6">
                  {searchMode === "ai"
                    ? tr(
                        "No verified businesses match that request in the planned market yet. Try another service or location, or browse categories.",
                      )
                    : tr("Try a different search or browse other categories.")}
                </p>
                <Button
                  onClick={clearSearch}
                  className="bg-gradient-to-r from-sky-700 to-blue-800 hover:from-sky-800 hover:to-blue-900"
                >
                  {tr("Clear filters and browse categories")}
                </Button>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Auth Helper */}
      <AuthHelper />
    </div>
  );
}

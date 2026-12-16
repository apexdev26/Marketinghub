import type { UserRole } from "@prisma/client";

export type NavItem = { label: string; href: string; icon: string; roles?: UserRole[]; phase?: number; exact?: boolean };
export type NavSection = { title?: string; items: NavItem[] };

export const NAV: NavSection[] = [
  {
    items: [
      { label: "Dashboard", href: "/dashboard", icon: "dashboard" },
      { label: "Tasks", href: "/tasks", icon: "tasks" },
      { label: "Approvals", href: "/approvals", icon: "approvals", roles: ["SUPER_ADMIN", "MANAGER"] },
      { label: "Projects", href: "/projects", icon: "projects" },
      { label: "Companies", href: "/companies", icon: "companies" },
    ],
  },
  {
    title: "SEO & AEO",
    items: [
      { label: "SEO Overview", href: "/seo", icon: "trend", exact: true },
      { label: "On-Page SEO", href: "/seo/pages", icon: "onpage" },
      { label: "Keywords", href: "/seo/keywords", icon: "keywords" },
      { label: "Backlinks", href: "/seo/backlinks", icon: "backlinks" },
      { label: "Guest Posts", href: "/seo/guest-posts", icon: "guest" },
      { label: "Citations", href: "/seo/citations", icon: "citations" },
      { label: "SEO Audits", href: "/seo/audits", icon: "audit" },
      { label: "AEO Visibility", href: "/aeo", icon: "aeo" },
    ],
  },
  {
    title: "Channels",
    items: [
      { label: "Google Business", href: "/google/business", icon: "gbp" },
      { label: "Analytics (GA4)", href: "/google/analytics", icon: "analytics" },
      { label: "Search Console", href: "/google/search-console", icon: "gsc" },
      { label: "Social Media", href: "/social", icon: "social", exact: true },
      { label: "Content Calendar", href: "/social/calendar", icon: "calendar" },
      { label: "Advertising", href: "/ads", icon: "ads" },
    ],
  },
  {
    title: "Intelligence",
    items: [
      { label: "Competitors", href: "/competitors", icon: "competitors", exact: true },
      { label: "Keyword Gap", href: "/competitors/gap", icon: "gap" },
      { label: "Backlink Checker", href: "/competitors/backlinks", icon: "linkcheck" },
      { label: "Competitor Ads", href: "/competitors/ads", icon: "adlibrary" },
      { label: "AI Assistant", href: "/ai", icon: "ai" },
      { label: "Reports", href: "/reports", icon: "reports" },
    ],
  },
  {
    title: "Administration",
    items: [
      { label: "Team", href: "/users", icon: "users" },
      { label: "Integrations", href: "/settings/integrations", icon: "integrations", roles: ["SUPER_ADMIN", "MANAGER"] },
      { label: "Activity Log", href: "/activity", icon: "activity" },
      { label: "Branding", href: "/settings/branding", icon: "branding", roles: ["SUPER_ADMIN"] },
      { label: "System Status", href: "/settings/system", icon: "system", roles: ["SUPER_ADMIN"] },
    ],
  },
];

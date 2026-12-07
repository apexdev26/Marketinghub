import { notFound, redirect } from "next/navigation";
import { CheckCircle2, Construction, Plug } from "lucide-react";
import { requirePageUser } from "@/lib/auth/session";
import { Badge, Card, CardHeader, LinkButton, PageHeader } from "@/components/ui";
import { providerByKey } from "@/lib/integrations/registry";

type Mod = { title: string; phase: number; category: string; summary: string; features: string[]; providers: string[] };

const MODULES: Record<string, Mod> = {
  "on-page-seo": { title: "On-Page SEO", phase: 2, category: "On-Page SEO", summary: "Page inventory with per-page SEO checklist, owner, status, priority and completion date.", features: ["Website URL & page inventory", "Title, meta description, H1–H3 analysis", "Keyword placement & internal linking", "Image ALT and optimisation", "Schema, canonical, robots.txt, XML sitemap checks", "Broken links, page speed, Core Web Vitals (PageSpeed API)", "Duplicate content detection & recommendations"], providers: ["pagespeed", "dataforseo"] },
  "off-page-seo": { title: "Backlinks & Off-Page SEO", phase: 2, category: "Backlinks", summary: "Backlink pipeline from prospect to verified, with CSV/Excel bulk import & export.", features: ["Guest posts, directories, citations, bookmarking, forums, outreach", "Full backlink record: source, destination, anchor, authority, link type", "9-stage status pipeline (Prospect → Verified / Lost)", "Referring domain & anchor text tracking", "Lost & broken backlink monitoring", "Screenshots & notes per link"], providers: ["ahrefs", "semrush", "dataforseo"] },
  keywords: { title: "Keyword Research & Planning", phase: 2, category: "Keyword Research", summary: "Keyword database with volume, difficulty, CPC, intent and page mapping.", features: ["Discovery, long-tail & local suggestions", "Grouping & mapping keywords to pages", "Competitor & gap analysis", "Ranking history", "Status workflow: Research Pending → Completed", "Bulk import/export"], providers: ["dataforseo", "semrush", "ahrefs", "google_search_console"] },
  "guest-posts": { title: "Guest Posting", phase: 2, category: "Guest Posting", summary: "Guest post site database, outreach tracking and client-wise publication reports.", features: ["Site database with niche, authority and traffic estimates (labelled)", "Contact & outreach tracking", "Content submission & publication status", "Published URL & backlink verification", "Cost per publication"], providers: ["ahrefs", "semrush"] },
  "seo-audits": { title: "SEO Audits & Monitoring", phase: 2, category: "SEO Audit", summary: "Scheduled technical audits with weekly/monthly comparisons.", features: ["Crawl, broken links, redirects", "Duplicate & missing metadata, missing ALT", "Indexability, sitemap and schema validation", "Mobile usability and performance"], providers: ["pagespeed", "dataforseo"] },
  aeo: { title: "AI Engine Optimization", phase: 6, category: "AEO", summary: "Track brand visibility in ChatGPT, Google AI Overviews/AI Mode, Perplexity, Claude, Copilot and Gemini.", features: ["Prompt/question tracking per company", "Brand mention & citation tracking", "Competitor mention comparison", "Results labelled API / Manual / Estimate", "Entity, schema and answer-content recommendations"], providers: ["openai", "anthropic", "gemini"] },
  "google-business": { title: "Google Business Profile", phase: 3, category: "Google Business Profile", summary: "Locations, profile info and review management with AI-drafted replies and manager approval.", features: ["Multiple profiles & locations", "Profile, services, categories, posts & photos", "Review inbox, assignment and unanswered tracking", "AI reply drafts → approval → publish via API", "Review dashboard & trends"], providers: ["google_business_profile"] },
  analytics: { title: "Google Analytics 4", phase: 3, category: "Analytics & Reporting", summary: "Company- and website-wise GA4 reporting with period comparison.", features: ["Users, sessions, engagement", "Channel breakdown: organic, direct, referral, social, paid", "Landing & top pages, geo, devices", "Conversions & lead generation", "Date presets + custom range, vs previous period"], providers: ["google_analytics"] },
  "search-console": { title: "Google Search Console", phase: 3, category: "On-Page SEO", summary: "Search performance, indexing and opportunities that convert into SEO tasks.", features: ["Clicks, impressions, CTR, position", "Queries, pages, countries, devices", "Indexing, sitemaps, URL inspection", "Winners/losers & high-impression low-CTR pages", "One click: opportunity → assigned task"], providers: ["google_search_console"] },
  social: { title: "Social Media", phase: 4, category: "Social Media", summary: "Facebook pages, content calendar with approvals, and performance reporting.", features: ["Multiple Meta Business portfolios & pages", "Content calendar: create, schedule, assign, approve", "Reach, impressions, engagement, followers", "Post & video performance", "Instagram-ready architecture"], providers: ["meta_pages"] },
  ads: { title: "Advertising", phase: 4, category: "Paid Ads", summary: "Meta Ads and Google Ads performance for authorized accounts.", features: ["Campaign / ad set / ad group / ad / keyword performance", "Spend, impressions, reach, clicks, CPC, CPM, CTR", "Leads, conversions, cost per result, conversion value", "Budget monitoring & search terms", "Quality Score where available"], providers: ["meta_ads", "google_ads"] },
  competitors: { title: "Competitor Intelligence", phase: 5, category: "Other", summary: "Competitor SEO comparison, backlink checker and public ad research.", features: ["Organic keyword & gap analysis", "Backlink & referring domain comparison", "Backlink checker for any domain (provider data only)", "Meta Ad Library & Google Ads Transparency Center research", "Competitor spend shown only when public; estimates clearly labelled"], providers: ["ahrefs", "semrush", "dataforseo", "meta_ad_library"] },
  "ai-assistant": { title: "AI Marketing Assistant", phase: 6, category: "Content", summary: "SEO, AEO, content, competitor and reporting assistants with mandatory human approval.", features: ["Titles, meta descriptions, FAQs, schema suggestions", "Blog topics, outlines, guest post drafts, captions, ad copy", "Competitor strengths/weaknesses & opportunities", "Performance summaries and corrective actions", "Every output reviewed before publication"], providers: ["openai", "anthropic", "gemini"] },
  reports: { title: "Reporting", phase: 7, category: "Analytics & Reporting", summary: "17 report types for employees, companies, websites, projects and campaigns.", features: ["Daily → yearly and custom periods", "KPIs, charts, previous-period comparison", "Employee contributions & task completion", "AI executive summary", "PDF / Excel / CSV export, scheduled email delivery"], providers: ["smtp", "google_sheets"] },
};

export default async function ModulePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  await requirePageUser();
  // Modules that have shipped live on their own pages.
  const LIVE: Record<string, string> = { social: "/social", ads: "/ads", analytics: "/google/analytics", competitors: "/competitors", aeo: "/aeo", "ai-assistant": "/ai", reports: "/reports" };
  if (LIVE[slug]) redirect(LIVE[slug]);
  const m = MODULES[slug];
  if (!m) notFound();
  return (
    <>
      <PageHeader title={m.title} description={m.summary} actions={<LinkButton variant="secondary" href={`/tasks?category=${encodeURIComponent(m.category)}`}>View {m.category} tasks</LinkButton>} />
      <div className="mb-6 flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        <Construction className="mt-0.5 size-4 shrink-0" />
        <div>
          <p className="font-medium">Scheduled for Phase {m.phase}</p>
          <p className="mt-0.5 text-amber-800">
            The database tables for this module already exist. Until the workspace ships, plan and track this work as tasks in the <b>{m.category}</b> category — they will carry over.
          </p>
        </div>
      </div>
      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="What this module will include" />
          <ul className="grid gap-3 p-5 sm:grid-cols-2">
            {m.features.map((f) => (
              <li key={f} className="flex gap-2 text-sm text-slate-700">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-brand-500" /> {f}
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardHeader title="Required connections" description="Configure in Settings → Integrations" />
          <ul className="divide-y divide-line">
            {m.providers.map((k) => {
              const p = providerByKey(k);
              return (
                p && (
                  <li key={k} className="flex items-center gap-3 px-5 py-3 text-sm">
                    <Plug className="size-4 text-slate-400" />
                    <span className="flex-1">{p.name}</span>
                    <Badge>{p.auth === "oauth2" ? "OAuth" : "API key"}</Badge>
                  </li>
                )
              );
            })}
          </ul>
        </Card>
      </div>
    </>
  );
}

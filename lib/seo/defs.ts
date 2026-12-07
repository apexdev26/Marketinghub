/**
 * Declarative definitions of the SEO record types. One definition drives:
 * validation (server), list columns, filters, create/edit forms, CSV/Excel
 * import mapping and export. Safe to import from client components.
 */

export const BACKLINK_STATUSES = ["PROSPECT_IDENTIFIED", "OUTREACH_PENDING", "OUTREACH_SENT", "NEGOTIATION", "CONTENT_SUBMITTED", "PUBLISHED", "VERIFIED", "REJECTED", "LOST"] as const;
export const LINK_TYPES = ["DOFOLLOW", "NOFOLLOW", "SPONSORED", "UGC"] as const;
export const KEYWORD_STATUSES = ["RESEARCH_PENDING", "APPROVED", "ASSIGNED", "IN_PROGRESS", "RANKING", "COMPLETED"] as const;
export const CITATION_STATUSES = ["PENDING", "SUBMITTED", "LIVE", "NEEDS_UPDATE", "REJECTED"] as const;
export const PAGE_STATUSES = ["NOT_STARTED", "IN_PROGRESS", "UNDER_REVIEW", "REVISION_REQUIRED", "COMPLETED"] as const;
export const PRIORITY_VALUES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
export const SEARCH_INTENTS = ["Informational", "Navigational", "Commercial", "Transactional", "Local"] as const;
export const CAMPAIGN_TYPES = [
  "Guest post",
  "Link insertion",
  "Outreach",
  "Business directory",
  "Local citation",
  "Article submission",
  "Blog submission",
  "Social bookmarking",
  "Forum participation",
  "Profile link",
  "PR / news",
  "Other",
] as const;
export const PAGE_TYPES = ["Home", "Service", "Product", "Category", "Location", "Blog post", "Landing page", "About", "Contact", "Other"] as const;

export type FieldType = "text" | "url" | "email" | "textarea" | "int" | "number" | "money" | "date" | "select" | "bool" | "tags" | "user" | "project" | "website" | "site";

export type FieldDef = {
  key: string;
  label: string;
  type: FieldType;
  options?: readonly string[];
  required?: boolean;
  /** show as a table column */
  list?: boolean;
  /** offer as a list filter (select/user/project/website types) */
  filter?: boolean;
  /** extra header names accepted on import (case-insensitive) */
  aliases?: string[];
  /** on import, match only the aliases (not the key/label) — for generic names like "Status" that clash with crawler exports */
  aliasesOnly?: boolean;
  /** hidden from create/edit forms (system-maintained) */
  readOnly?: boolean;
  help?: string;
  min?: number;
  max?: number;
  /** grid span in forms */
  wide?: boolean;
};

export type ResourceKey = "keywords" | "backlinks" | "guest-posts" | "guest-sites" | "citations" | "pages";

export type ResourceDef = {
  key: ResourceKey;
  model: "keyword" | "backlink" | "guestPost" | "guestPostSite" | "citation" | "seoPage";
  title: string;
  singular: string;
  description: string;
  /** "company" = tenant data scoped by companyId; "global" = shared database (guest post sites) */
  scope: "company" | "global";
  fields: FieldDef[];
  searchFields: string[];
  statusField?: string;
  statusOptions?: readonly string[];
  /** natural key used to upsert on import */
  uniqueKey?: string[];
  defaultSort: { field: string; dir: "asc" | "desc" };
  taskCategory: string;
  /** which assignee relation name exists on the model (for includes) */
  hasAssignee: boolean;
  hasProject: boolean;
  hasWebsite: boolean;
};

const ASSIGNEE: FieldDef = { key: "assigneeId", label: "Assigned to", type: "user", list: true, filter: true, aliases: ["assignee", "assigned employee", "owner"] };
// NB: "campaign" is NOT an alias here — backlinks have a separate "Campaign type" column.
const PROJECT: FieldDef = { key: "projectId", label: "Project / campaign", type: "project", filter: true, aliases: ["project", "project name"] };
const WEBSITE: FieldDef = { key: "websiteId", label: "Website", type: "website", filter: true, aliases: ["website", "site"] };

export const RESOURCES: Record<ResourceKey, ResourceDef> = {
  keywords: {
    key: "keywords",
    model: "keyword",
    title: "Keywords",
    singular: "keyword",
    description: "Keyword research, planning, page mapping and rank tracking.",
    scope: "company",
    searchFields: ["keyword", "group", "targetUrl"],
    statusField: "status",
    statusOptions: KEYWORD_STATUSES,
    uniqueKey: ["keyword", "location", "websiteId"],
    defaultSort: { field: "searchVolume", dir: "desc" },
    taskCategory: "Keyword Research",
    hasAssignee: true,
    hasProject: true,
    hasWebsite: true,
    fields: [
      { key: "keyword", label: "Keyword", type: "text", required: true, list: true, wide: true, aliases: ["query", "term"] },
      WEBSITE,
      PROJECT,
      { key: "location", label: "Target location", type: "text", list: true, aliases: ["country", "location name", "geo"], help: "e.g. United States, London" },
      { key: "language", label: "Language", type: "text", aliases: ["lang"], help: "ISO code, e.g. en" },
      { key: "searchVolume", label: "Search volume", type: "int", list: true, min: 0, aliases: ["volume", "avg monthly searches", "search volume"] },
      { key: "difficulty", label: "Difficulty (0-100)", type: "int", list: true, min: 0, max: 100, aliases: ["kd", "keyword difficulty"] },
      { key: "cpc", label: "CPC", type: "money", list: true, min: 0, aliases: ["cost per click"] },
      { key: "competition", label: "Competition (0-1)", type: "number", min: 0, max: 1 },
      { key: "intent", label: "Search intent", type: "select", options: SEARCH_INTENTS, list: true, filter: true, aliases: ["search intent"] },
      { key: "group", label: "Group / cluster", type: "text", list: true, filter: false, aliases: ["cluster", "keyword group", "topic"] },
      { key: "targetUrl", label: "Mapped page URL", type: "url", aliases: ["target url", "landing page", "url"], wide: true },
      { key: "status", label: "Status", type: "select", options: KEYWORD_STATUSES, list: true, filter: true },
      ASSIGNEE,
      { key: "currentPosition", label: "Rank", type: "number", list: true, readOnly: true },
      { key: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  backlinks: {
    key: "backlinks",
    model: "backlink",
    title: "Backlinks",
    singular: "backlink",
    description: "Off-page link building pipeline: prospects to verified links, with lost-link monitoring.",
    scope: "company",
    searchFields: ["sourceUrl", "destinationUrl", "anchorText", "refDomain", "notes"],
    statusField: "status",
    statusOptions: BACKLINK_STATUSES,
    uniqueKey: ["sourceUrl", "destinationUrl"],
    defaultSort: { field: "updatedAt", dir: "desc" },
    taskCategory: "Backlinks",
    hasAssignee: true,
    hasProject: true,
    hasWebsite: true,
    fields: [
      { key: "sourceUrl", label: "Source URL (linking page)", type: "url", required: true, list: true, wide: true, aliases: ["source", "source url", "referring page", "from url", "linking url"] },
      { key: "destinationUrl", label: "Destination URL (our page)", type: "url", required: true, list: true, wide: true, aliases: ["destination", "target", "target url", "to url"] },
      WEBSITE,
      PROJECT,
      { key: "campaignType", label: "Campaign type", type: "select", options: CAMPAIGN_TYPES, list: true, filter: true, aliases: ["type", "campaign", "link building type"] },
      { key: "anchorText", label: "Anchor text", type: "text", list: true, aliases: ["anchor"] },
      { key: "linkType", label: "Link type", type: "select", options: LINK_TYPES, list: true, filter: true, aliases: ["rel", "follow"] },
      { key: "authority", label: "Authority score", type: "int", list: true, min: 0, max: 100, aliases: ["da", "dr", "domain authority", "domain rating", "authority score"] },
      { key: "authorityMetric", label: "Authority metric", type: "text", help: "Which metric, e.g. DR (Ahrefs), DA (Moz)", aliases: ["metric"] },
      { key: "status", label: "Status", type: "select", options: BACKLINK_STATUSES, list: true, filter: true },
      { key: "submittedAt", label: "Submission date", type: "date", aliases: ["submitted", "submission date"] },
      { key: "publishedAt", label: "Publication date", type: "date", aliases: ["published", "publication date"] },
      { key: "verifiedAt", label: "Verification date", type: "date", readOnly: true },
      { key: "cost", label: "Cost", type: "money", min: 0, aliases: ["price"] },
      ASSIGNEE,
      { key: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  "guest-posts": {
    key: "guest-posts",
    model: "guestPost",
    title: "Guest posts",
    singular: "guest post",
    description: "Outreach, content submission and publication tracking per client.",
    scope: "company",
    searchFields: ["title", "publishedUrl", "targetUrl", "anchorText", "notes"],
    statusField: "status",
    statusOptions: BACKLINK_STATUSES,
    // Re-importing an export updates posts matched by publisher + title (untitled rows are always new).
    uniqueKey: ["siteId", "title"],
    defaultSort: { field: "updatedAt", dir: "desc" },
    taskCategory: "Guest Posting",
    hasAssignee: true,
    hasProject: true,
    hasWebsite: false,
    fields: [
      { key: "siteId", label: "Publisher site", type: "site", required: true, list: true, filter: true, aliases: ["site", "domain", "publisher"] },
      { key: "title", label: "Article title", type: "text", list: true, wide: true },
      PROJECT,
      { key: "targetUrl", label: "Target URL (our page)", type: "url", aliases: ["target", "destination url"] },
      { key: "anchorText", label: "Anchor text", type: "text", aliases: ["anchor"] },
      { key: "contentUrl", label: "Draft document URL", type: "url", aliases: ["doc", "draft"] },
      { key: "status", label: "Status", type: "select", options: BACKLINK_STATUSES, list: true, filter: true },
      { key: "outreachAt", label: "Outreach date", type: "date", aliases: ["outreach date"] },
      { key: "submittedAt", label: "Content submitted", type: "date", aliases: ["submitted"] },
      { key: "publishedUrl", label: "Published article URL", type: "url", list: true, wide: true, aliases: ["published url", "article url", "live url"] },
      { key: "publishedAt", label: "Publication date", type: "date", aliases: ["published"] },
      { key: "verifiedAt", label: "Backlink verified", type: "date", readOnly: true },
      { key: "cost", label: "Cost", type: "money", list: true, min: 0, aliases: ["price", "fee"] },
      ASSIGNEE,
      { key: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  "guest-sites": {
    key: "guest-sites",
    model: "guestPostSite",
    title: "Guest post sites",
    singular: "publisher site",
    description: "Shared database of publishers for guest posting (available to all companies).",
    scope: "global",
    searchFields: ["domain", "niche", "category", "contactName", "contactEmail", "notes"],
    uniqueKey: ["domain"],
    defaultSort: { field: "authority", dir: "desc" },
    taskCategory: "Guest Posting",
    hasAssignee: false,
    hasProject: false,
    hasWebsite: false,
    fields: [
      { key: "domain", label: "Domain", type: "text", required: true, list: true, aliases: ["website", "site", "url"], help: "e.g. industryblog.com" },
      { key: "niche", label: "Niche", type: "text", list: true, aliases: ["industry"] },
      { key: "category", label: "Category", type: "text", list: true },
      { key: "authority", label: "Authority score", type: "int", list: true, min: 0, max: 100, aliases: ["da", "dr", "domain authority", "domain rating"] },
      { key: "authorityMetric", label: "Authority metric", type: "text", help: "e.g. DR (Ahrefs)", aliases: ["metric"] },
      { key: "trafficEstimate", label: "Traffic estimate / month", type: "int", list: true, min: 0, aliases: ["traffic", "organic traffic"], help: "Always shown as an estimate" },
      { key: "linkType", label: "Link type offered", type: "select", options: LINK_TYPES, list: true, filter: true },
      { key: "cost", label: "Price per post", type: "money", list: true, min: 0, aliases: ["price", "cost"] },
      { key: "contactName", label: "Contact name", type: "text", aliases: ["contact"] },
      { key: "contactEmail", label: "Contact email", type: "email", aliases: ["email"] },
      { key: "contactUrl", label: "Contact / submission page", type: "url", aliases: ["write for us", "submission url"] },
      { key: "isActive", label: "Active", type: "bool" },
      { key: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  citations: {
    key: "citations",
    model: "citation",
    title: "Citations",
    singular: "citation",
    description: "Local citation & business directory submissions with NAP consistency.",
    scope: "company",
    searchFields: ["directory", "listingUrl", "category", "notes"],
    statusField: "status",
    statusOptions: CITATION_STATUSES,
    uniqueKey: ["directory"],
    defaultSort: { field: "updatedAt", dir: "desc" },
    taskCategory: "Citations",
    hasAssignee: true,
    hasProject: true,
    hasWebsite: false,
    fields: [
      { key: "directory", label: "Directory", type: "text", required: true, list: true, aliases: ["directory name", "platform", "site"] },
      { key: "directoryUrl", label: "Directory URL", type: "url", aliases: ["directory url"] },
      { key: "category", label: "Category", type: "text", list: true },
      PROJECT,
      { key: "status", label: "Status", type: "select", options: CITATION_STATUSES, list: true, filter: true },
      { key: "listingUrl", label: "Listing URL", type: "url", list: true, wide: true, aliases: ["listing", "live url"] },
      { key: "napConsistent", label: "NAP consistent", type: "bool", list: true, aliases: ["nap", "nap ok"] },
      { key: "authority", label: "Authority score", type: "int", min: 0, max: 100, aliases: ["da", "dr"] },
      { key: "cost", label: "Cost", type: "money", min: 0 },
      { key: "submittedAt", label: "Submitted", type: "date", list: true, aliases: ["submission date"] },
      { key: "liveAt", label: "Went live", type: "date", aliases: ["live date"] },
      ASSIGNEE,
      { key: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  pages: {
    key: "pages",
    model: "seoPage",
    title: "On-page SEO",
    singular: "page",
    description: "Page inventory with SEO checklist, owner, status, priority and completion date.",
    scope: "company",
    searchFields: ["url", "title", "targetKeyword", "h1"],
    statusField: "status",
    statusOptions: PAGE_STATUSES,
    uniqueKey: ["url"],
    defaultSort: { field: "updatedAt", dir: "desc" },
    taskCategory: "On-Page SEO",
    hasAssignee: true,
    hasProject: true,
    hasWebsite: true,
    fields: [
      { key: "url", label: "Page URL", type: "url", required: true, list: true, wide: true, aliases: ["address", "page", "page url"] },
      { ...WEBSITE, required: true },
      PROJECT,
      { key: "pageType", label: "Page type", type: "select", options: PAGE_TYPES, list: true, filter: true, aliases: ["type"] },
      { key: "targetKeyword", label: "Target keyword", type: "text", list: true, aliases: ["keyword", "focus keyword"] },
      { key: "title", label: "Title tag", type: "text", wide: true, aliases: ["title", "title 1", "meta title"] },
      { key: "metaDescription", label: "Meta description", type: "textarea", wide: true, aliases: ["meta description", "meta description 1", "description"] },
      { key: "h1", label: "H1", type: "text", wide: true, aliases: ["h1-1", "h1 1"] },
      { key: "canonicalUrl", label: "Canonical URL", type: "url", aliases: ["canonical", "canonical link element 1"] },
      // Crawler exports (e.g. Screaming Frog) have an HTTP "Status" column — only map our explicit header names.
      { key: "status", label: "Status", type: "select", options: PAGE_STATUSES, list: true, filter: true, aliasesOnly: true, aliases: ["SEO status", "page status", "workflow status"] },
      { key: "priority", label: "Priority", type: "select", options: PRIORITY_VALUES, list: true, filter: true },
      ASSIGNEE,
      { key: "completedAt", label: "Completion date", type: "date", list: true },
      { key: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
};

export const isResourceKey = (k: string): k is ResourceKey => k in RESOURCES;

/** Default on-page SEO checklist (created for every page). */
export const PAGE_CHECKLIST: { key: string; label: string }[] = [
  { key: "title", label: "Title tag optimised (30–60 chars, includes keyword)" },
  { key: "meta", label: "Meta description optimised (70–160 chars, compelling)" },
  { key: "h1", label: "Exactly one H1 containing the target keyword" },
  { key: "headings", label: "Logical H2/H3 structure" },
  { key: "url", label: "Clean, short, descriptive URL" },
  { key: "keyword", label: "Keyword in first 100 words & naturally throughout" },
  { key: "alt", label: "All images have descriptive ALT text" },
  { key: "images", label: "Images compressed / modern formats, sized correctly" },
  { key: "internal", label: "Internal links to & from relevant pages" },
  { key: "external", label: "Relevant external links (no broken links)" },
  { key: "schema", label: "Schema markup implemented & valid" },
  { key: "canonical", label: "Canonical tag correct" },
  { key: "indexable", label: "Indexable (no accidental noindex, in sitemap)" },
  { key: "speed", label: "Page speed / Core Web Vitals acceptable" },
  { key: "mobile", label: "Mobile-friendly (viewport, tap targets, font sizes)" },
  { key: "content", label: "Content depth, uniqueness & search intent match" },
];

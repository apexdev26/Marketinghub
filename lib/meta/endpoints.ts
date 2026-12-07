// Official Meta endpoints. META_API_BASE_OVERRIDE (testing only) routes every call to a mock server.
// Never set it in production.
const o = () => process.env.META_API_BASE_OVERRIDE?.replace(/\/$/, "");
export const META_VERSION = () => process.env.META_GRAPH_VERSION ?? "v23.0";

export const M = {
  get dialog() { return o() ? `${o()}/dialog/oauth` : `https://www.facebook.com/${META_VERSION()}/dialog/oauth`; },
  get graph() { return o() ? `${o()}/graph` : `https://graph.facebook.com/${META_VERSION()}`; },
  /** Video uploads go to the dedicated video host. */
  get video() { return o() ? `${o()}/graph` : `https://graph-video.facebook.com/${META_VERSION()}`; },
};

/** What each Meta product needs. One Facebook Login can grant both; each gets its own company connection. */
export const META_PRODUCTS = {
  pages: {
    provider: "meta_pages",
    label: "Facebook Pages",
    scopes: ["pages_show_list", "pages_read_engagement", "read_insights", "pages_manage_posts", "business_management"],
    required: ["pages_show_list"],
  },
  ads: {
    provider: "meta_ads",
    label: "Meta Ads",
    scopes: ["ads_read", "business_management"],
    required: ["ads_read"],
  },
} as const;
export type MetaProduct = keyof typeof META_PRODUCTS;
export const isMetaProduct = (p: string): p is MetaProduct => Object.hasOwn(META_PRODUCTS, p); // not `in`: "constructor"/"toString" must not pass
export const metaProductOfProvider = (provider: string) => (Object.entries(META_PRODUCTS).find(([, v]) => v.provider === provider)?.[0] ?? null) as MetaProduct | null;
export const META_PROVIDERS: string[] = Object.values(META_PRODUCTS).map((p) => p.provider);

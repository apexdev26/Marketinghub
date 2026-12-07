/* Demo SEO data for local development (all source = MANUAL; no fabricated "live" metrics).
 * Idempotent: skips if any keyword exists. Run: npm run db:seed:seo */
import { PrismaClient, type BacklinkStatus, type KeywordStatus, type CitationStatus } from "@prisma/client";
import { PAGE_CHECKLIST } from "../lib/seo/defs";

const db = new PrismaClient();
const cal = (n: number) => {
  const d = new Date(Date.now() + n * 864e5);
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
};

async function main() {
  if ((await db.keyword.count()) > 0) return console.log("SEO demo data already present — skipping.");
  const companies = await db.company.findMany({ include: { websites: true, projects: true, members: { include: { user: true } } } });
  const sites = await Promise.all(
    [
      ["industryinsights.example", "Business", "Guest blog", 54, 12000, 120],
      ["localguide.example", "Local", "Directory/blog", 38, 4000, 60],
      ["healthjournal.example", "Health", "Magazine", 61, 35000, 250],
      ["outdoorlife.example", "Outdoor", "Blog", 47, 18000, 150],
      ["legalweekly.example", "Legal", "News", 58, 9000, 300],
      ["saasreview.example", "Technology", "Review site", 66, 52000, 400],
    ].map(([domain, niche, category, authority, traffic, cost]) =>
      db.guestPostSite.create({ data: { domain: domain as string, niche: niche as string, category: category as string, authority: authority as number, authorityMetric: "DR (Ahrefs)", trafficEstimate: traffic as number, cost: cost as number, contactEmail: `editor@${domain}` } }),
    ),
  );

  const kwStatuses: KeywordStatus[] = ["RESEARCH_PENDING", "APPROVED", "ASSIGNED", "IN_PROGRESS", "RANKING", "COMPLETED"];
  const blStatuses: BacklinkStatus[] = ["PROSPECT_IDENTIFIED", "OUTREACH_PENDING", "OUTREACH_SENT", "NEGOTIATION", "CONTENT_SUBMITTED", "PUBLISHED", "VERIFIED", "VERIFIED", "REJECTED", "LOST"];
  const ctStatuses: CitationStatus[] = ["PENDING", "SUBMITTED", "LIVE", "LIVE", "NEEDS_UPDATE"];
  const anchors = ["brand name", "click here", "best service near me", "official website", "learn more", "expert guide"];

  for (const c of companies) {
    const site = c.websites[0];
    if (!site) continue;
    const members = c.members.map((m) => m.user).filter((u) => u.role === "MEMBER");
    const project = c.projects[0];
    const base = site.url.replace(/\/$/, "");
    const topic = c.businessCategory?.split(" ")[0].toLowerCase() ?? "service";

    // Pages
    const paths = ["/", "/services", "/about", "/contact", "/blog/getting-started", "/locations"];
    const pageIds: string[] = [];
    for (const [i, p] of paths.entries()) {
      const page = await db.seoPage.create({
        data: {
          companyId: c.id,
          websiteId: site.id,
          projectId: project?.id,
          url: `${base}${p}`,
          pageType: ["Home", "Service", "About", "Contact", "Blog post", "Location"][i],
          targetKeyword: i < 2 ? `${topic} ${i ? "services" : "company"}` : null,
          title: i === 0 ? `${c.name} | ${c.businessCategory}` : null,
          status: (["IN_PROGRESS", "NOT_STARTED", "COMPLETED", "NOT_STARTED", "UNDER_REVIEW", "NOT_STARTED"] as const)[i],
          priority: (["HIGH", "HIGH", "LOW", "MEDIUM", "MEDIUM", "MEDIUM"] as const)[i],
          completedAt: i === 2 ? cal(-5) : null,
          assigneeId: members[i % Math.max(1, members.length)]?.id,
          checklist: { create: PAGE_CHECKLIST.map((ck, j) => ({ key: ck.key, label: ck.label, sort: j, done: i === 2 || (i === 0 && j < 6) })) },
        },
      });
      pageIds.push(page.id);
    }

    // Keywords (manual metrics, manual ranks)
    const kws = [`${topic} near me`, `best ${topic}`, `${topic} cost`, `${topic} reviews`, `affordable ${topic}`, `${topic} services`, `how to choose a ${topic}`, `${topic} ${c.targetLocations[0]?.toLowerCase() ?? "local"}`];
    for (const [i, k] of kws.entries()) {
      const pos = i % 3 === 0 ? null : 3 + i * 4;
      const kw = await db.keyword.create({
        data: {
          companyId: c.id,
          websiteId: site.id,
          projectId: project?.id,
          keyword: k,
          location: c.targetCountry ?? "",
          searchVolume: [2400, 1300, 880, 590, 480, 390, 260, 210][i],
          difficulty: [42, 55, 31, 28, 35, 47, 22, 18][i],
          cpc: [4.2, 3.1, 2.5, 1.8, 2.2, 3.9, 1.1, 2.7][i],
          intent: ["Local", "Commercial", "Commercial", "Commercial", "Transactional", "Commercial", "Informational", "Local"][i],
          group: i < 4 ? "Core" : "Supporting",
          targetUrl: `${base}${i < 2 ? "/services" : "/"}`,
          pageId: pageIds[i < 2 ? 1 : 0],
          status: kwStatuses[i % kwStatuses.length],
          assigneeId: members[i % Math.max(1, members.length)]?.id,
          source: "MANUAL",
          currentPosition: pos,
          previousPosition: pos == null ? null : pos + (i % 2 ? 3 : -2),
          bestPosition: pos,
          rankCheckedAt: pos == null ? null : cal(-1),
          rankSource: pos == null ? null : "MANUAL",
        },
      });
      if (pos != null) {
        for (let w = 4; w >= 1; w--) await db.keywordRanking.create({ data: { keywordId: kw.id, date: cal(-7 * w), position: pos + w * 2, source: "MANUAL", provider: "Seed data" } });
        await db.keywordRanking.create({ data: { keywordId: kw.id, date: cal(-1), position: pos, source: "MANUAL", provider: "Seed data" } });
      }
    }

    // Backlinks
    for (let i = 0; i < 10; i++) {
      const s = sites[(i + companies.indexOf(c)) % sites.length];
      const status = blStatuses[i];
      const sourceUrl = `https://${s.domain}/articles/${topic}-${i + 1}`;
      await db.backlink.create({
        data: {
          companyId: c.id,
          websiteId: site.id,
          projectId: project?.id,
          campaignType: ["Guest post", "Outreach", "Business directory", "Link insertion", "Article submission"][i % 5],
          sourceUrl,
          refDomain: s.domain,
          destinationUrl: `${base}${i % 2 ? "/services" : "/"}`,
          anchorText: anchors[i % anchors.length],
          authority: s.authority,
          authorityMetric: "DR (Ahrefs)",
          linkType: i % 4 === 3 ? "NOFOLLOW" : "DOFOLLOW",
          status,
          submittedAt: i >= 4 ? cal(-30 + i) : null,
          publishedAt: ["PUBLISHED", "VERIFIED", "LOST"].includes(status) ? cal(-20 + i) : null,
          assigneeId: members[i % Math.max(1, members.length)]?.id,
          cost: i % 3 === 0 ? 100 : null,
          source: "MANUAL",
        },
      });
    }

    // Guest posts
    for (let i = 0; i < 4; i++) {
      const s = sites[(i * 2 + companies.indexOf(c)) % sites.length];
      const status = (["OUTREACH_SENT", "CONTENT_SUBMITTED", "PUBLISHED", "VERIFIED"] as const)[i];
      await db.guestPost.create({
        data: {
          companyId: c.id,
          projectId: project?.id,
          siteId: s.id,
          title: [`10 questions to ask before hiring a ${topic}`, `The ${topic} checklist for 2026`, `How ${c.name} approaches quality`, `A local guide to ${topic}`][i],
          targetUrl: `${base}/services`,
          anchorText: anchors[i],
          status,
          outreachAt: cal(-40 + i),
          submittedAt: i >= 1 ? cal(-25 + i) : null,
          publishedUrl: i >= 2 ? `https://${s.domain}/guest/${topic}-${i}` : null,
          publishedAt: i >= 2 ? cal(-10 + i) : null,
          cost: s.cost,
          assigneeId: members[i % Math.max(1, members.length)]?.id,
        },
      });
    }

    // Citations
    for (const [i, d] of ["Google Business Profile", "Bing Places", "Apple Business Connect", "Yelp", "Yellow Pages", "Foursquare", "Hotfrog", "Cylex"].entries()) {
      const status = ctStatuses[i % ctStatuses.length];
      await db.citation.create({
        data: {
          companyId: c.id,
          projectId: project?.id,
          directory: d,
          category: i < 3 ? "Core" : "General",
          status,
          napConsistent: status === "LIVE" ? i % 4 !== 3 : null,
          submittedAt: status !== "PENDING" ? cal(-15 + i) : null,
          liveAt: status === "LIVE" ? cal(-5 + i) : null,
          listingUrl: status === "LIVE" ? `https://listing.example/${d.toLowerCase().replace(/\s+/g, "-")}/${c.slug}` : null,
          assigneeId: members[i % Math.max(1, members.length)]?.id,
        },
      });
    }
  }
  console.log(`SEO demo data: ${await db.keyword.count()} keywords, ${await db.backlink.count()} backlinks, ${await db.guestPost.count()} guest posts, ${await db.citation.count()} citations, ${await db.seoPage.count()} pages.`);
}

main().finally(() => db.$disconnect());

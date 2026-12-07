// Pure unit tests (no server). Run: npx tsx --conditions=react-server --test tests/units.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseNumberish, mapHeaders } from "../lib/seo/records";
import { inconclusive } from "../lib/seo/verify";
import { RESOURCES } from "../lib/seo/defs";
import { ga4Date, mapGa4Rows, mapGbpLocation, mapGbpReview, mapGscRows } from "../lib/google/mappers";
import { resolveRange } from "../lib/google/ranges";
import { composeMessage, engagementOf, fromMinor, insightDay, mapAdInsight, mapPageInsights } from "../lib/meta/mappers";
import { adKpis, formatCustomerId, mapGadsMetrics, normalizeCustomerId } from "../lib/ads/mappers";
import { sniffMedia } from "../lib/social/validation";
import { mediaProblem } from "../lib/social/publish";
import { col, dateCell } from "../lib/manual-import";
import { backlinkTarget, normalizeDomain, topTerms } from "../lib/competitors/domains";
import { gapCounts, keywordGap } from "../lib/competitors/gap-core";
import { detect, excerpt, nameVariants } from "../lib/aeo/detect";
import { cleanItem, listItems, normLine, splitVariants } from "../lib/ai/text";
import { bucketKeys, nextRun, resolvePeriod, schedulePeriod } from "../lib/reports/period";
import { changeIsGood, fmtChange, fmtValue } from "../lib/reports/format";
import { toCsv } from "../lib/reports/export";

import { base32Decode, base32Encode, newRecoveryCodes, normRecovery, otpauthUrl, totp, verifyTotp } from "../lib/auth/totp";

const iso = (d: Date) => d.toISOString().slice(0, 10);

test("Review of Phases 5–8: header priority, approved-text cleanup, brand-name variants, domain boundaries", () => {
  // Import columns: the first NAME in priority order wins, not the first column in the file.
  assert.equal(col({ Type: "text", Nofollow: "true", __row: "2" }, "Nofollow", "Link type", "Type"), "true");
  assert.equal(col({ Type: "text" }, "Nofollow", "Link type", "Type"), "text");
  assert.equal(col({ "Link Type": "nofollow" }, "Nofollow", "Link type"), "nofollow");
  // Bold list items can be applied; the approved wording (case) is what gets stored.
  assert.equal(normLine("1. **Best Plumber Austin**"), normLine("best plumber austin"));
  assert.equal(cleanItem("1. **“Best Plumber Austin | Acme”**"), "Best Plumber Austin | Acme");
  // "Plumbing Co" must not turn into the generic word "plumbing"; multi-word names still lose the suffix.
  assert.deepEqual(nameVariants(["Plumbing Co", "Acme Dental Ltd"]), ["plumbing co", "acme dental ltd", "acme dental"]);
  const d = detect("Compare acme.com.au with others; acme.com is cheaper.", [], { names: [], domains: ["acme.com"] }, []);
  assert.equal(d.brandMentions, 1, "acme.com doesn't match acme.com.au");
  assert.equal(detect("See acme.com.au", [], { names: [], domains: ["acme.com"] }, []).brandMentioned, false);
});

test("Phase 8: TOTP matches RFC 6238 vectors; drift window, replay protection, recovery codes", () => {
  const secret = base32Encode(Buffer.from("12345678901234567890"));
  assert.equal(secret, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.equal(base32Decode("gezd gnbv-gy3tqojq gezdgnbvgy3tqojq").toString(), "12345678901234567890");
  // RFC 6238 Appendix B (SHA-1), last 6 digits of the 8-digit values.
  assert.equal(totp(secret, 59_000), "287082");
  assert.equal(totp(secret, 1111111109_000), "081804");
  assert.equal(totp(secret, 1234567890_000), "005924");
  assert.equal(totp(secret, 2000000000_000), "279037");
  const now = 1234567890_000;
  const step = Math.floor(now / 30_000);
  assert.equal(verifyTotp(secret, "005924", { now }), step);
  assert.equal(verifyTotp(secret, totp(secret, now - 30_000), { now }), step - 1, "one step of clock drift accepted");
  assert.equal(verifyTotp(secret, totp(secret, now - 90_000), { now }), null, "older codes refused");
  assert.equal(verifyTotp(secret, "005924", { now, lastStep: step }), null, "a used code can't be replayed");
  assert.equal(verifyTotp(secret, "00592", { now }), null);
  assert.equal(verifyTotp(secret, "abcdef", { now }), null);
  assert.equal(verifyTotp(secret, " 005 924 ", { now }), step, "spaces ignored");
  assert.match(otpauthUrl(secret, "a+b@x.com"), /^otpauth:\/\/totp\/MarketingHub:a%2Bb%40x\.com\?secret=GEZD/);
  const codes = newRecoveryCodes();
  assert.equal(new Set(codes).size, 10);
  assert.ok(codes.every((c) => /^[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}$/.test(c)));
  assert.equal(normRecovery(" ABCD-efgh-2345 "), "abcdefgh2345");
});

test("Phase 7: report periods, schedule run times, value formatting", () => {
  const now = new Date("2026-02-11T15:00:00Z"); // a Wednesday
  const p = (k: Parameters<typeof resolvePeriod>[0]) => { const r = resolvePeriod(k, now); return [iso(r.start), iso(r.end), iso(r.prevStart), iso(r.prevEnd), r.label]; };
  assert.deepEqual(p("DAILY"), ["2026-02-10", "2026-02-10", "2026-02-09", "2026-02-09", "2026-02-10"]);
  assert.deepEqual(p("WEEKLY"), ["2026-02-02", "2026-02-08", "2026-01-26", "2026-02-01", "Week of 2026-02-02"], "last complete Mon–Sun week");
  assert.deepEqual(p("MONTHLY"), ["2026-01-01", "2026-01-31", "2025-12-01", "2025-12-31", "January 2026"], "crosses the year boundary");
  assert.deepEqual(p("QUARTERLY"), ["2025-10-01", "2025-12-31", "2025-07-01", "2025-09-30", "Q4 2025"]);
  assert.deepEqual(p("YEARLY"), ["2025-01-01", "2025-12-31", "2024-01-01", "2024-12-31", "2025"]);
  const leap = resolvePeriod("MONTHLY", new Date("2024-03-05T00:00:00Z"));
  assert.equal(iso(leap.end), "2024-02-29");
  assert.equal(leap.days, 29);
  const c = resolvePeriod("CUSTOM", now, { from: new Date("2026-01-10"), to: new Date("2026-01-19") });
  assert.deepEqual([iso(c.prevStart), iso(c.prevEnd), c.days], ["2025-12-31", "2026-01-09", 10], "previous period has the same length");
  assert.throws(() => resolvePeriod("CUSTOM", now, { from: new Date("2026-01-19"), to: new Date("2026-01-10") }), /before the start/);
  assert.throws(() => resolvePeriod("CUSTOM", now, { from: new Date("2026-01-19"), to: new Date("2026-03-01") }), /future/);
  assert.throws(() => resolvePeriod("CUSTOM", now, { from: new Date("2023-01-01"), to: new Date("2026-01-01") }), /two years/);
  assert.throws(() => resolvePeriod("CUSTOM", now), /start and end/);

  assert.equal(bucketKeys({ start: new Date("2026-01-01"), end: new Date("2026-01-31") }).length, 31, "daily buckets for a month");
  const wk = bucketKeys({ start: new Date("2025-10-01"), end: new Date("2025-12-31") });
  assert.equal(wk[0], "2025-09-29", "weekly buckets start on Monday");
  assert.deepEqual(bucketKeys({ start: new Date("2025-01-01"), end: new Date("2025-12-31") }).slice(0, 2), ["2025-01", "2025-02"]);

  assert.equal(nextRun("WEEKLY", now).toISOString(), "2026-02-16T06:00:00.000Z", "next Monday 06:00 UTC");
  assert.equal(nextRun("WEEKLY", new Date("2026-02-16T07:00:00Z")).toISOString(), "2026-02-23T06:00:00.000Z", "run on Monday → the following Monday");
  assert.equal(nextRun("MONTHLY", now).toISOString(), "2026-03-01T06:00:00.000Z");
  assert.equal(nextRun("QUARTERLY", new Date("2026-12-15T00:00:00Z")).toISOString(), "2027-01-01T06:00:00.000Z");
  assert.equal(nextRun("YEARLY", now).toISOString(), "2027-01-01T06:00:00.000Z");
  assert.equal(nextRun("CUSTOM", now, 10).toISOString(), "2026-02-21T06:00:00.000Z");
  const sp = schedulePeriod("CUSTOM", now, 14);
  assert.deepEqual([iso(sp.start), iso(sp.end)], ["2026-01-28", "2026-02-10"]);

  assert.equal(fmtValue(null), "—");
  assert.equal(fmtValue(1234.6), "1,235");
  assert.equal(fmtValue(0.1234, "pct"), "12.3%");
  assert.equal(fmtValue(1234.5, "money", "USD"), "$1,234.50");
  assert.equal(fmtValue(1234.5, "money"), "1,234.5", "no currency symbol invented");
  assert.equal(fmtChange({ value: 150, prev: 100 }), "+50.0%");
  assert.equal(fmtChange({ value: 5, prev: 0 }), "new");
  assert.equal(fmtChange({ value: 0, prev: 0 }), null);
  assert.equal(fmtChange({ value: 0.2, prev: 0.25, unit: "pct" }), "−5.0 pts");
  assert.equal(fmtChange({ value: 4.5, prev: 7, unit: "pos" }), "−2.5");
  assert.equal(fmtChange({ value: 10, prev: undefined }), null);
  assert.equal(changeIsGood({ value: 4.5, prev: 7, invert: true }), true, "a lower position is better");
  assert.equal(changeIsGood({ value: 120, prev: 100, invert: true }), false, "higher cost is worse");
  assert.equal(changeIsGood({ value: 3, prev: 3 }), null);

  const csv = toCsv({ title: "T", aiSummary: null, data: { generatedAt: "2026-02-11T00:00:00Z", scope: { type: "company", label: "X", companies: [] }, period: { kind: "MONTHLY", label: "Jan", start: "2026-01-01", end: "2026-01-31", prevStart: "2025-12-01", prevEnd: "2025-12-31" }, sections: [{ key: "work", title: "Work", source: "Platform", available: true, kpis: [{ label: "Done", value: 3, prev: 2 }], charts: [], tables: [{ title: "Tasks", columns: [{ key: "t", label: "Task" }], rows: [{ t: "=HYPERLINK(\"http://evil\")" }, { t: "-1+2" }, { t: "Normal" }] }], notes: [] }] } });
  assert.ok(csv.startsWith("﻿"), "BOM so Excel reads UTF-8");
  assert.match(csv, /Work,Done,3,2,\+50\.0%/);
  assert.ok(csv.includes(`"'=HYPERLINK(""http://evil"")"`) && csv.includes("'-1+2"), "formula injection neutralised");
});

test("Phase 6: AEO mention/citation detection is exact; AI draft text helpers", () => {
  assert.deepEqual(nameVariants(["Acme Dental Ltd", "AD"]), ["acme dental ltd", "acme dental"], "legal suffix stripped; 2-letter names ignored");
  const comps = [{ id: "c1", names: ["Rival One"], domains: ["rival.example"] }, { id: "c2", names: ["Smile"], domains: ["smile.example"] }];
  const d = detect("Try ACME DENTAL or Rival One. Acme Dental's prices are fair; see acme.example. Smiles are great.", ["https://www.acme.example/p", "https://blog.rival.example/x", "notaurl"], { names: ["Acme Dental Ltd"], domains: ["acme.example"] }, comps);
  assert.equal(d.brandMentioned, true);
  assert.equal(d.brandMentions, 3, "case-insensitive name ×2 + domain");
  assert.equal(d.brandFirstAt, 4);
  assert.equal(d.cited, true, "www. subdomain counts");
  assert.deepEqual(d.citedDomains, ["acme.example", "blog.rival.example"]);
  assert.deepEqual(d.competitorsMentioned, ["c1"], "\"Smiles\" is not the brand \"Smile\" (word boundary)");
  assert.deepEqual(d.competitorsCited, ["c1"], "subdomain of a competitor domain");
  assert.equal(detect("Nothing here", [], { names: ["Acme"], domains: ["acme.example"] }, []).brandMentioned, false);
  assert.equal(detect("We like notacme.example", ["https://notacme.example/"], { names: [], domains: ["acme.example"] }, []).cited, false, "lookalike domains don't count");
  assert.match(excerpt("x".repeat(300) + " Acme Dental rocks", 301)!, /^…x+ Acme Dental rocks$/);
  assert.equal(normLine("  2. “Dental Implants | Acme”  "), "dental implants | acme");
  assert.deepEqual(listItems("Intro\n1. One\n- **Two**\n* Three\nnot a list"), ["One", "Two", "Three"]);
  assert.deepEqual(splitVariants("A\n---\nB\n  ---  \nC"), ["A", "B", "C"]);
});

test("Phase 5: domain normalisation, backlink targets, gap classification, message terms", () => {
  assert.equal(normalizeDomain("https://WWW.Example.co.uk/path?q=1"), "example.co.uk");
  assert.equal(normalizeDomain("shop.example.com"), "shop.example.com");
  for (const bad of ["", "localhost", "10.0.0.1", "http://[::1]/", "example", "javascript:alert(1)", "exa mple.com"]) assert.throws(() => normalizeDomain(bad), Error, bad);
  assert.deepEqual(backlinkTarget("https://www.example.com/"), { target: "example.com", type: "domain" });
  assert.deepEqual(backlinkTarget("https://example.com/blog/post?x=1#top"), { target: "https://example.com/blog/post?x=1", type: "url" });
  const rows = keywordGap(
    [{ keyword: "A", position: 5 }, { keyword: "b", position: 12 }, { keyword: "c", position: 1 }, { keyword: "d", position: 3 }, { keyword: "z", position: 150 }],
    { "x.com": [{ keyword: "a", position: 2, searchVolume: 1000 }, { keyword: "B", position: 15 }, { keyword: "e", position: 4, searchVolume: 500 }, { keyword: "d", position: 3 }, { keyword: "z", position: 9 }], "y.com": [{ keyword: "e", position: 1 }] },
  );
  const t = Object.fromEntries(rows.map((r) => [r.keyword.toLowerCase(), r.type]));
  assert.deepEqual(t, { a: "weak", b: "strong", c: "unique", d: "shared", e: "missing", z: "missing" }, "case-insensitive; beyond top 100 = not ranking");
  assert.equal(rows.find((r) => r.keyword === "e")!.bestDomain, "y.com");
  assert.equal(rows.find((r) => r.keyword.toLowerCase() === "a")!.searchVolume, 1000, "metrics taken from whichever set has them");
  assert.deepEqual(gapCounts(rows), { missing: 2, weak: 1, strong: 1, shared: 1, unique: 1 });
  const terms = topTerms(["0% financing on implants", "Implants with 0% financing", "Acme implants sale"], ["Acme"]);
  assert.ok(terms.some((x) => x.term === "financing" && x.count === 2), "counted once per text");
  assert.ok(terms.some((x) => x.term === "implants" && x.count === 3) && !terms.some((x) => x.term === "acme"));
});

test("review4: manual-import dates reject impossible months and days", () => {
  assert.equal(dateCell("2026-02-28").toISOString().slice(0, 10), "2026-02-28");
  for (const bad of ["2026-13-01", "2026-00-15", "2026-02-30", "2026-1-5"]) assert.throws(() => dateCell(bad), Error, bad);
});

test("Google mappers follow the documented response shapes", () => {
  assert.equal(ga4Date("20261125").toISOString(), "2026-11-25T00:00:00.000Z");
  const rows = mapGa4Rows(
    [
      // order: totalUsers, newUsers, sessions, engagedSessions, userEngagementDuration, keyEvents, activeUsers
      { dimensionValues: [{ value: "20261125" }, { value: "/a" }], metricValues: ["12", "5", "20", "12", "600", "2", "10"].map((value) => ({ value })) },
      { dimensionValues: [{ value: "20261125" }, { value: "/b" }], metricValues: ["1", "1", "3", "1", "30", "0", "1"].map((value) => ({ value })) },
    ],
    "page",
    1,
  );
  assert.equal(rows.length, 1, "top-N per day");
  assert.deepEqual([rows[0].dimensionValue, rows[0].sessions, rows[0].avgEngagementSec, rows[0].conversions], ["/a", 20, 60, 2]);
  const g = mapGscRows([{ keys: ["2026-11-20", "dentist"], clicks: 3, impressions: 100, ctr: 0.03, position: 4.5 }], "query");
  assert.deepEqual([g[0].query, g[0].page, g[0].clicks, g[0].date.toISOString().slice(0, 10)], ["dentist", "", 3, "2026-11-20"]);
  const r = mapGbpReview({ reviewId: "x", reviewer: { isAnonymous: true }, starRating: "FOUR", comment: "Super!\n\n(Translated by Google)\nGreat!", createTime: "2026-01-02T00:00:00Z", reviewReply: { comment: "Thanks", updateTime: "2026-01-03T00:00:00Z" } });
  assert.deepEqual([r.rating, r.reviewerName, r.content, r.replyText], [4, "Anonymous", "Super!", "Thanks"]);
  const l = mapGbpLocation({ title: "Shop", storefrontAddress: { addressLines: ["1 St"], locality: "Town", regionCode: "GB" }, categories: { primaryCategory: { displayName: "Dentist" } } });
  assert.deepEqual([l.name, l.address, l.category], ["Shop", "1 St, Town, GB", "Dentist"]);
});

test("Meta mappers: Pacific day boundaries, no double-counted actions, minor-unit budgets, captions", () => {
  assert.equal(insightDay("2026-11-02T08:00:00+0000"), "2026-11-01", "PST: end of 1 Nov");
  assert.equal(insightDay("2026-07-02T07:00:00+0000"), "2026-07-01", "PDT: end of 1 Jul");
  // review4: DST start (8 Mar 2026 is 23 h long) and end (1 Nov 2026 is 25 h long) map to their own days
  assert.equal(insightDay("2026-03-08T08:00:00+0000"), "2026-03-07");
  assert.equal(insightDay("2026-03-09T07:00:00+0000"), "2026-03-08", "DST start day");
  assert.equal(insightDay("2026-11-01T07:00:00+0000"), "2026-10-31");
  assert.equal(insightDay("2026-11-02T08:00:00+0000"), "2026-11-01", "DST end day");
  const days = mapPageInsights([{ name: "page_impressions", period: "day", values: [{ value: 10, end_time: "2026-11-02T08:00:00+0000" }] }, { name: "page_fans", period: "lifetime", values: [{ value: 5, end_time: "2026-11-02T08:00:00+0000" }] }], { page_impressions: "impressions", page_fans: "followers" });
  assert.deepEqual(Object.fromEntries(days), { "2026-11-01": { impressions: 10 } }, "non-day periods ignored");
  const ins = mapAdInsight({ date_start: "2026-11-01", spend: "12.30", impressions: "100", clicks: "4", actions: [{ action_type: "lead", value: "3" }, { action_type: "onsite_conversion.lead_grouped", value: "3" }, { action_type: "omni_purchase", value: "2" }, { action_type: "purchase", value: "2" }], action_values: [{ action_type: "omni_purchase", value: "80" }, { action_type: "purchase", value: "80" }] });
  assert.deepEqual([ins.spend, ins.leads, ins.conversions, ins.conversionValue, ins.reach], [12.3, 3, 2, 80, null]);
  assert.equal(mapAdInsight({ date_start: "2026-11-01", actions: [{ action_type: "onsite_conversion.lead_grouped", value: "4" }] }).leads, 4, "specific type only when 'lead' is absent");
  assert.equal(mapAdInsight({ date_start: "2026-11-01" }).leads, null, "no lead actions → null, not 0");
  assert.equal(fromMinor("5000", "GBP"), 50);
  assert.equal(fromMinor("5000", "JPY"), 5000);
  assert.equal(fromMinor("0", "USD"), null);
  assert.equal(composeMessage("Hello", ["#a", "b", ""]), "Hello\n\n#a #b");
  assert.equal(engagementOf({ reactions: null, comments: null, shares: null }), null);
});

test("Google Ads mappers and derived KPIs", () => {
  assert.deepEqual(mapGadsMetrics({ costMicros: "12345678", impressions: "1000", clicks: "50", conversions: 2.5, conversionsValue: 100.254 }), { spend: 12.35, impressions: 1000, clicks: 50, conversions: 2.5, conversionValue: 100.25 });
  assert.equal(formatCustomerId("1112223333"), "111-222-3333");
  assert.equal(normalizeCustomerId("111-222-3333"), "1112223333");
  const k = adKpis({ spend: 100, impressions: 0, clicks: 0, conversions: 0, conversionValue: null, leads: null });
  assert.deepEqual([k.ctr, k.cpc, k.cpm, k.costPerConversion, k.costPerLead, k.roas], [null, null, null, null, null, null], "no division by zero shown as 0");
  assert.equal(adKpis({ spend: 50, impressions: 1000, clicks: 25, conversions: 5, conversionValue: 200, leads: 10 }).cpm, 50);
});

test("social media sniffing ignores the claimed type", () => {
  assert.equal(sniffMedia(Buffer.from("89504e470d0a1a0a0000", "hex")), "image/png");
  assert.equal(sniffMedia(Buffer.from("ffd8ffe000104a464946", "hex")), "image/jpeg");
  assert.equal(sniffMedia(Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42")])), "video/mp4");
  assert.equal(sniffMedia(Buffer.from("<svg onload=alert(1)>")), null);
  assert.equal(mediaProblem([{ mimeType: "video/mp4" }, { mimeType: "image/png" }]), "Photos and a video can't be combined in one post");
  assert.equal(mediaProblem(Array.from({ length: 11 }, () => ({ mimeType: "image/png" }))), "A post can contain at most 10 photos");
});

test("date ranges: previous period has equal length and ends the day before", () => {
  const r = resolveRange({ range: "7d" });
  assert.equal(r.days, 7);
  assert.equal(r.prevEnd.getTime(), r.start.getTime() - 864e5);
  assert.equal((r.prevEnd.getTime() - r.prevStart.getTime()) / 864e5 + 1, 7);
  const c = resolveRange({ range: "custom", from: "2026-01-10", to: "2026-01-01" });
  assert.equal(c.days, 28, "invalid custom range falls back to 28 days");
  const lm = resolveRange({ range: "last_month" });
  assert.equal(lm.start.getUTCDate(), 1);
  // presets end on the last complete day; future custom ranges fall back
  assert.equal(r.partial, false);
  assert.equal(resolveRange({ range: "today" }).partial, true);
  const future = resolveRange({ range: "custom", from: "2099-01-01", to: "2099-01-10" });
  assert.ok(future.days > 0 && future.key === "custom" && future.days === 28, "future custom range falls back to 28 days");
  const anchored = resolveRange({ range: "7d" }, "28d", { today: new Date("2026-11-20T00:00:00Z"), lastComplete: new Date("2026-11-20T00:00:00Z") });
  assert.equal(anchored.end.toISOString().slice(0, 10), "2026-11-20");
});

test("number parsing for imports", () => {
  assert.equal(parseNumberish("1,200"), 1200);
  assert.equal(parseNumberish("1,200.50"), 1200.5);
  assert.equal(parseNumberish("2,50"), 2.5);
  assert.equal(parseNumberish("$ 4.20"), 4.2);
  assert.equal(parseNumberish("45%"), 45);
  assert.equal(parseNumberish("45%", true), 0.45);
  assert.ok(Number.isNaN(parseNumberish("abc") as number));
  assert.ok(Number.isNaN(parseNumberish("1.2.3") as number));
  assert.equal(parseNumberish(""), "");
});

test("transient HTTP results never mark a link LOST", () => {
  for (const r of ["ERROR", "HTTP_401", "HTTP_403", "HTTP_429", "HTTP_500", "HTTP_503"]) assert.equal(inconclusive(r), true, r);
  for (const r of ["LINK_MISSING", "HTTP_404", "HTTP_410"]) assert.equal(inconclusive(r), false, r);
});

test("import header mapping: no alias collisions, template headers, crawler 'Status' not mapped", () => {
  const b = mapHeaders(RESOURCES.backlinks, ["Source URL", "Destination URL", "Campaign", "Assigned to (email)", "Project"]);
  assert.equal(b["Campaign"], "campaignType");
  assert.equal(b["Assigned to (email)"], "assigneeId");
  assert.equal(b["Project"], "projectId");
  const p = mapHeaders(RESOURCES.pages, ["Address", "Status", "Status Code", "Title 1", "SEO status"]);
  assert.equal(p["Address"], "url");
  assert.equal(p["Title 1"], "title");
  assert.equal(p["Status"], undefined, "Screaming Frog 'Status' must not map to workflow status");
  assert.equal(p["SEO status"], "status");
});

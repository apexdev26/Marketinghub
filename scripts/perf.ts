/**
 * Load test for "hundreds of companies, websites and team members" (Phase 8). Seeds a large TEMPORARY dataset
 * ("ZZ Perf …" companies, zz-perf-* users), times key pages and APIs as a Super Admin and as a member, and removes
 * everything again. Never run against production.
 *
 *   npx tsx --conditions=react-server scripts/perf.ts seed      # ~300 companies, 30k tasks, 45k backlinks, 144k rankings…
 *   BASE_URL=http://localhost:3100 npx tsx --conditions=react-server scripts/perf.ts measure
 *   npx tsx --conditions=react-server scripts/perf.ts clean
 */
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../lib/auth/password";

for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z_]+)="?(.*?)"?$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const db = new PrismaClient();
const N = { companies: Number(process.env.PERF_COMPANIES ?? 300), users: 30, tasksPer: 100, linksPer: 150, kwPer: 60, ranksPer: 8, citationsPer: 20, logsPer: 150 };
const PASSWORD = "ZzPerf-Load-2026";
const BASE = process.env.BASE_URL ?? "http://localhost:3000";

const id = (p: string, i: number) => `zzperf${p}${String(i).padStart(7, "0")}`;
const day = (n: number) => new Date(Date.now() - n * 864e5);
const pick = <T,>(a: T[], i: number) => a[i % a.length];
async function chunked<T>(rows: T[], fn: (c: T[]) => Promise<unknown>, size = 5000) {
  for (let i = 0; i < rows.length; i += size) await fn(rows.slice(i, i + size));
}

async function seed() {
  if (await db.company.findFirst({ where: { name: { startsWith: "ZZ Perf" } } })) throw new Error("Perf data already exists — run `clean` first");
  const t0 = Date.now();
  const hash = await hashPassword(PASSWORD);
  const admin = (await db.user.findFirst({ where: { role: "SUPER_ADMIN" } }))!;
  const users = Array.from({ length: N.users }, (_, i) => ({ id: id("u", i), email: `zz-perf-${i}@marketinghub.test`, fullName: `ZZ Perf User ${i}`, passwordHash: hash, role: i < 5 ? ("MANAGER" as const) : ("MEMBER" as const), emailVerifiedAt: new Date() }));
  await db.user.createMany({ data: users });
  const companies = Array.from({ length: N.companies }, (_, i) => ({ id: id("c", i), name: `ZZ Perf ${String(i).padStart(3, "0")}`, slug: `zz-perf-${i}`, managerId: users[i % 5].id }));
  await db.company.createMany({ data: companies });
  // Members: each member user belongs to ~25 companies and is assigned to one project in each.
  const members = users.slice(5);
  const cm = companies.flatMap((c, i) => [members[i % members.length], members[(i + 7) % members.length]].map((u) => ({ companyId: c.id, userId: u.id })));
  await db.companyMember.createMany({ data: cm, skipDuplicates: true });
  const websites = companies.flatMap((c, i) => [0, 1].map((w) => ({ id: id("w", i * 2 + w), companyId: c.id, name: w ? "Shop" : "Main site", url: `https://${w ? "shop." : "www."}zz-perf-${i}.example/` })));
  await db.website.createMany({ data: websites });
  const projects = companies.flatMap((c, i) => [0, 1, 2].map((p) => ({ id: id("p", i * 3 + p), companyId: c.id, name: `Project ${p + 1}`, websiteId: websites[i * 2 + (p % 2)].id })));
  await db.project.createMany({ data: projects });
  await db.projectAssignment.createMany({ data: cm.map((m, i) => ({ projectId: projects[(Number(m.companyId.slice(7)) * 3) + (i % 3)].id, userId: m.userId })), skipDuplicates: true });
  const statuses = ["NOT_STARTED", "IN_PROGRESS", "UNDER_REVIEW", "REVISION_REQUIRED", "COMPLETED", "COMPLETED", "COMPLETED"] as const;
  const tasks = companies.flatMap((c, ci) =>
    Array.from({ length: N.tasksPer }, (_, k) => {
      const i = ci * N.tasksPer + k;
      const status = pick([...statuses], i);
      const assignee = cm[(ci * 2 + (k % 2)) % cm.length].userId;
      return { id: id("t", i), companyId: c.id, projectId: projects[ci * 3 + (k % 3)].id, title: `ZZ perf task ${i} — ${pick(["write landing page copy", "fix meta tags", "build citations", "outreach batch", "monthly report"], k)}`, category: pick(["On-Page SEO", "Backlinks", "Citations", "Content", "Reporting"], k), status, priority: pick(["LOW", "MEDIUM", "HIGH", "URGENT"] as const, k), createdById: admin.id, assigneeId: assignee, dueDate: day((k % 60) - 20), completedAt: status === "COMPLETED" ? day(k % 90) : null, createdAt: day((k % 120) + 1), submittedAt: status === "UNDER_REVIEW" ? day(1) : null };
    }),
  );
  await chunked(tasks, (c) => db.task.createMany({ data: c }));
  const links = companies.flatMap((c, ci) =>
    Array.from({ length: N.linksPer }, (_, k) => {
      const i = ci * N.linksPer + k;
      const st = pick(["PUBLISHED", "VERIFIED", "LOST", "OUTREACH_SENT", "PROSPECT_IDENTIFIED"] as const, k);
      return { id: id("b", i), companyId: c.id, websiteId: websites[ci * 2].id, sourceUrl: `https://site${k % 400}.example/post-${i}`, refDomain: `site${k % 400}.example`, destinationUrl: `https://www.zz-perf-${ci}.example/`, status: st, campaignType: pick(["Guest post", "Business directory", "Outreach", "Link insertion"], k), publishedAt: st === "PUBLISHED" || st === "VERIFIED" || st === "LOST" ? day(k % 200) : null, lastCheckedAt: day(k % 30), assigneeId: cm[(ci * 2) % cm.length].userId, linkType: pick(["DOFOLLOW", "NOFOLLOW"] as const, k) };
    }),
  );
  await chunked(links, (c) => db.backlink.createMany({ data: c }));
  const kws = companies.flatMap((c, ci) => Array.from({ length: N.kwPer }, (_, k) => ({ id: id("k", ci * N.kwPer + k), companyId: c.id, websiteId: websites[ci * 2].id, keyword: `zz perf keyword ${k} ${ci}`, searchVolume: (k * 37) % 5000, location: "United Kingdom" })));
  await chunked(kws, (c) => db.keyword.createMany({ data: c }));
  const ranks = kws.flatMap((k, i) => Array.from({ length: N.ranksPer }, (_, w) => ({ keywordId: k.id, date: new Date(new Date(day(w * 7)).toISOString().slice(0, 10)), position: ((i + w * 3) % 60) + 1, source: "MANUAL" as const })));
  await chunked(ranks, (c) => db.keywordRanking.createMany({ data: c, skipDuplicates: true }), 10000);
  const cits = companies.flatMap((c, ci) => Array.from({ length: N.citationsPer }, (_, k) => ({ companyId: c.id, directory: `Directory ${k}`, status: pick(["LIVE", "SUBMITTED", "PENDING"] as const, k), liveAt: k % 3 === 0 ? day(k * 3) : null })));
  await chunked(cits, (c) => db.citation.createMany({ data: c }));
  const logs = companies.flatMap((c, ci) => Array.from({ length: N.logsPer }, (_, k) => ({ userId: admin.id, action: "zzperf.seed", entityType: "Task", entityId: id("t", ci * N.tasksPer + (k % N.tasksPer)), companyId: c.id, summary: `ZZ perf activity ${k}`, createdAt: day(k % 60) })));
  await chunked(logs, (c) => db.activityLog.createMany({ data: c }));
  const notes = users.flatMap((u) => Array.from({ length: 200 }, (_, k) => ({ userId: u.id, type: "TASK_ASSIGNED" as const, title: `ZZ perf notification ${k}`, link: "/tasks", readAt: k % 3 === 0 ? day(1) : null, createdAt: day(k % 30) })));
  await chunked(notes, (c) => db.notification.createMany({ data: c }));
  console.log(JSON.stringify({ seededInSec: Math.round((Date.now() - t0) / 1000), companies: companies.length, users: users.length, websites: websites.length, projects: projects.length, tasks: tasks.length, backlinks: links.length, keywords: kws.length, rankings: ranks.length, citations: cits.length, activity: logs.length, notifications: notes.length }));
}

async function clean() {
  const cs = await db.company.findMany({ where: { name: { startsWith: "ZZ Perf" } }, select: { id: true } });
  const ids = cs.map((c) => c.id);
  await db.activityLog.deleteMany({ where: { action: "zzperf.seed" } });
  await chunked(ids, (c) => db.company.deleteMany({ where: { id: { in: c } } }), 50);
  const u = await db.user.deleteMany({ where: { email: { startsWith: "zz-perf-" } } });
  console.log(JSON.stringify({ companiesRemoved: ids.length, usersRemoved: u.count }));
}

async function measure() {
  const login = async (email: string, password: string) => {
    const r = await fetch(`${BASE}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json", origin: BASE }, body: JSON.stringify({ email, password }) });
    if (r.status !== 200) throw new Error(`login ${email}: ${r.status}`);
    return r.headers.get("set-cookie")!.match(/mh_session=[^;]+/)![0];
  };
  const who = { admin: await login("admin@marketinghub.test", process.env.SEED_PASSWORD ?? "Welcome2Hub!"), member: await login("zz-perf-5@marketinghub.test", PASSWORD) };
  const anyTask = (await db.task.findFirst({ where: { id: { startsWith: "zzperf" } }, select: { id: true, companyId: true } }))!;
  const targets: [string, string, string?][] = [
    ["GET", "/dashboard"], ["GET", "/tasks"], ["GET", "/companies"], ["GET", "/projects"], ["GET", "/approvals"], ["GET", "/seo"], ["GET", "/seo/backlinks"], ["GET", "/seo/keywords"], ["GET", "/seo/citations"], ["GET", "/activity"], ["GET", "/notifications"], ["GET", "/users"], ["GET", "/reports"], ["GET", "/search?q=landing"], [`GET`, `/tasks/${anyTask.id}`], [`GET`, `/companies/${anyTask.companyId}`],
    ["GET", "/api/v1/tasks?pageSize=50"], ["GET", "/api/v1/tasks?status=COMPLETED&sort=dueDate"], ["GET", "/api/v1/seo/backlinks?pageSize=50"], ["GET", "/api/v1/seo/keywords?pageSize=50"], ["GET", "/api/v1/companies"], ["GET", "/api/v1/notifications"], ["GET", "/api/v1/activity"], ["GET", "/api/v1/lookup?q=zz%20perf"], ["GET", "/api/v1/tasks?format=csv"],
    ["POST", "/api/v1/reports", JSON.stringify({ scopeType: "all", type: "complete", periodKind: "MONTHLY" })],
    ["POST", "/api/v1/reports", JSON.stringify({ scopeType: "company", companyId: anyTask.companyId, type: "complete", periodKind: "QUARTERLY" })],
  ];
  const created: string[] = [];
  const out: { role: string; route: string; status: number; medianMs: number; maxMs: number }[] = [];
  for (const [role, cookie] of Object.entries(who)) {
    for (const [method, url, body] of targets) {
      if (role === "member" && url.includes("scopeType\":\"all")) continue;
      const times: number[] = [];
      let status = 0;
      for (let i = 0; i < (method === "POST" ? 1 : 3); i++) {
        const t = performance.now();
        const r = await fetch(`${BASE}${url}`, { method, headers: { cookie, origin: BASE, ...(body ? { "Content-Type": "application/json" } : {}) }, body, redirect: "manual" });
        const text = await r.text();
        times.push(performance.now() - t);
        status = r.status;
        if (method === "POST" && r.status === 200) created.push(JSON.parse(text).id);
      }
      times.sort((a, b) => a - b);
      out.push({ role, route: `${method} ${url.slice(0, 60)}${url.includes("reports") && body ? ` (${JSON.parse(body).scopeType})` : ""}`, status, medianMs: Math.round(times[Math.floor(times.length / 2)]), maxMs: Math.round(times[times.length - 1]) });
    }
  }
  if (created.length) await db.report.deleteMany({ where: { id: { in: created } } });
  console.table(out);
  const slow = out.filter((o) => o.medianMs > 1500);
  console.log(slow.length ? `SLOW (>1.5 s): ${slow.map((s) => `${s.role} ${s.route} ${s.medianMs}ms`).join("; ")}` : "All under 1.5 s");
}

const cmd = process.argv[2];
(cmd === "seed" ? seed() : cmd === "clean" ? clean() : cmd === "measure" ? measure() : Promise.reject(new Error("usage: perf.ts seed|measure|clean")))
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());

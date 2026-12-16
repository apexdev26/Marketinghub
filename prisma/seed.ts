/* Seed: demo organisation for local development & QA.
 * Default: ONE demo company (Brightsmile Dental) with the whole demo team — what you see in the demo app.
 * SEED_FULL=1: four companies with separate teams — the fixture the automated tests use (company isolation).
 * Credentials are documented in README.md ("Demo accounts"). Never seed a production database. */
import { PrismaClient, type Priority, type TaskStatus } from "@prisma/client";
import bcrypt from "bcryptjs";

const db = new PrismaClient();
const DEMO_PASSWORD = process.env.SEED_PASSWORD ?? "Welcome2Hub!";

const day = (n: number) => new Date(Date.now() + n * 864e5);
// Calendar dates (start/due/deadline/joining) are stored as UTC midnight, exactly like the app's date inputs.
const cal = (n: number) => {
  const d = day(n);
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
};

async function main() {
  if ((await db.user.count()) > 0 && process.env.SEED_FORCE !== "1") {
    console.log("Database already has users — skipping seed (set SEED_FORCE=1 after `npm run db:reset` to reseed).");
    return;
  }
  const hash = await bcrypt.hash(DEMO_PASSWORD, 12);
  const now = new Date();

  // Permissions catalogue (for future custom roles)
  const { PERMISSIONS } = await import("../lib/auth/permissions");
  for (const key of Object.keys(PERMISSIONS)) {
    await db.permission.upsert({ where: { key }, create: { key }, update: {} });
  }

  const mk = (email: string, fullName: string, role: "SUPER_ADMIN" | "MANAGER" | "MEMBER", designation: string, department: string, reportingManagerId?: string) =>
    db.user.create({ data: { email, fullName, role, designation, department, passwordHash: hash, emailVerifiedAt: now, joiningDate: cal(-400 + Math.floor(Math.random() * 300)), reportingManagerId, phone: "+1 555 0100" } });

  const admin = await mk("admin@marketinghub.test", "Aarav Mehta", "SUPER_ADMIN", "Head of Digital Marketing", "Management");
  const m1 = await mk("priya.manager@marketinghub.test", "Priya Sharma", "MANAGER", "SEO Team Lead", "SEO", admin.id);
  const m2 = await mk("daniel.manager@marketinghub.test", "Daniel Brooks", "MANAGER", "Social & Paid Lead", "Social & Paid", admin.id);
  const members = await Promise.all([
    mk("rohan@marketinghub.test", "Rohan Verma", "MEMBER", "SEO Executive", "SEO", m1.id),
    mk("sara@marketinghub.test", "Sara Khan", "MEMBER", "Content Writer", "Content", m1.id),
    mk("leo@marketinghub.test", "Leo Martins", "MEMBER", "Link Builder", "SEO", m1.id),
    mk("mia@marketinghub.test", "Mia Chen", "MEMBER", "Social Media Executive", "Social & Paid", m2.id),
    mk("omar@marketinghub.test", "Omar Haddad", "MEMBER", "PPC Specialist", "Social & Paid", m2.id),
  ]);
  const [rohan, sara, leo, mia, omar] = members;

  const allCompanies = [
    { name: "Brightsmile Dental", businessCategory: "Healthcare · Dental clinics", website: "https://brightsmile.example", targetCountry: "United Kingdom", targetLocations: ["London", "Croydon", "Bromley"], managerId: m1.id, team: [rohan, sara, leo], marketingObjectives: "Rank top-3 for 'dentist near me' in South London; +40% booked consultations from organic." },
    { name: "Northwind Outdoor Gear", businessCategory: "E-commerce · Outdoor retail", website: "https://northwind-outdoor.example", targetCountry: "United States", targetLocations: ["Colorado", "Utah", "Washington"], managerId: m2.id, team: [mia, omar, sara], marketingObjectives: "Scale paid social ROAS to 4x; grow Instagram to 50k followers." },
    { name: "Apex Legal Partners", businessCategory: "Professional services · Law firm", website: "https://apexlegal.example", targetCountry: "Canada", targetLocations: ["Toronto", "Mississauga"], managerId: m1.id, team: [rohan, leo], marketingObjectives: "Build topical authority for personal injury; 60 quality referring domains this year." },
    { name: "Greenleaf SaaS", businessCategory: "B2B Software", website: "https://greenleaf.example", targetCountry: "Global", targetLocations: ["United States", "United Kingdom", "Australia"], managerId: m2.id, team: [sara, omar, mia, rohan], marketingObjectives: "Increase demo requests from organic + AI answer engines; launch AEO programme." },
  ];
  const full = process.env.SEED_FULL === "1";
  const companies = full ? allCompanies : [{ ...allCompanies[0], team: [rohan, sara, leo, mia, omar] }];
  console.log(full ? "Seeding the full four-company test fixture." : "Seeding one demo company (set SEED_FULL=1 for the four-company test fixture).");

  const statuses: TaskStatus[] = ["NOT_STARTED", "IN_PROGRESS", "UNDER_REVIEW", "REVISION_REQUIRED", "COMPLETED"];
  const priorities: Priority[] = ["LOW", "MEDIUM", "HIGH", "URGENT"];
  const templates: [string, string][] = [
    ["Optimise title tags & meta descriptions for service pages", "On-Page SEO"],
    ["Fix broken internal links found in crawl", "SEO Audit"],
    ["Publish guest post on industry blog (DR 50+)", "Guest Posting"],
    ["Submit NAP citations to top 20 local directories", "Citations"],
    ["Keyword research for new location landing pages", "Keyword Research"],
    ["Outreach to 25 relevant websites for link insertions", "Backlinks"],
    ["Add FAQ schema to top 10 pages", "On-Page SEO"],
    ["Draft 4 social posts for next week's calendar", "Social Media"],
    ["Reply to unanswered Google reviews", "Google Business Profile"],
    ["Monthly performance report for client", "Analytics & Reporting"],
    ["Track brand mentions for 15 AEO prompts", "AEO"],
    ["Write blog: '10 questions to ask before…'", "Content"],
  ];

  let n = 0;
  for (const c of companies) {
    const { team, ...data } = c;
    const company = await db.company.create({
      data: {
        ...data,
        slug: c.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        email: `marketing@${c.website.replace("https://", "")}`,
        primaryContact: "Client Marketing Lead",
        members: { create: [{ userId: c.managerId }, ...team.map((u) => ({ userId: u.id }))] },
      },
    });
    const site = await db.website.create({ data: { companyId: company.id, name: "Main website", url: c.website, cms: n % 2 ? "Shopify" : "WordPress" } });
    if (n === 3) await db.website.create({ data: { companyId: company.id, name: "Docs portal", url: "https://docs.greenleaf.example", cms: "Docusaurus" } });

    const p1 = await db.project.create({
      data: {
        companyId: company.id,
        websiteId: site.id,
        name: n % 2 ? "Growth Sprint — Paid & Social" : "SEO Retainer 2026",
        status: "ACTIVE",
        startDate: cal(-60),
        deadline: cal(45 + n * 10),
        objectives: c.marketingObjectives,
        targetKeywords: ["near me", "best", "reviews"].map((k) => `${c.businessCategory.split(" ")[0].toLowerCase()} ${k}`),
        targetLocations: c.targetLocations,
        budget: 2500 + n * 1500,
        assignments: { create: team.map((u) => ({ userId: u.id })) },
      },
    });
    const p2 = await db.project.create({
      data: { companyId: company.id, websiteId: site.id, name: "Local & Citation Building", status: n === 2 ? "PLANNING" : "ACTIVE", startDate: cal(-20), deadline: cal(70), assignments: { create: team.slice(0, 2).map((u) => ({ userId: u.id })) } },
    });

    for (let i = 0; i < 10; i++) {
      const [title, category] = templates[(i + n * 3) % templates.length];
      const status = statuses[(i + n) % statuses.length];
      const assignee = team[i % team.length];
      const project = i % 3 === 2 ? p2 : p1;
      const due = cal(-6 + i * 2 - n);
      const t = await db.task.create({
        data: {
          companyId: company.id,
          projectId: project.id,
          title,
          category,
          description: `Scope for ${c.name}:\n- Follow the SEO playbook\n- Attach screenshots or links as proof of work\n- Submit for approval when done`,
          status,
          priority: priorities[(i * 7 + n) % 4],
          progress: status === "COMPLETED" ? 100 : status === "UNDER_REVIEW" ? 90 : status === "IN_PROGRESS" ? 40 : status === "REVISION_REQUIRED" ? 70 : 0,
          assigneeId: assignee.id,
          createdById: c.managerId,
          startDate: cal(-14),
          dueDate: due,
          estimatedHours: 2 + (i % 5),
          actualHours: status === "COMPLETED" ? 2 + (i % 4) : null,
          submittedAt: ["UNDER_REVIEW", "COMPLETED"].includes(status) ? day(-2) : null,
          completedAt: status === "COMPLETED" ? day(-1 - (i % 10)) : null,
          reviewNote: status === "REVISION_REQUIRED" ? "Please add screenshots of the live changes and fix the two missing ALT tags." : null,
          activities: { create: { userId: c.managerId, action: "created", createdAt: day(-14) } },
        },
      });
      // Make sure the assignee sees the project
      await db.projectAssignment.upsert({ where: { projectId_userId: { projectId: project.id, userId: assignee.id } }, create: { projectId: project.id, userId: assignee.id }, update: {} });
      if (i % 3 === 0) {
        await db.taskComment.createMany({
          data: [
            { taskId: t.id, authorId: c.managerId, body: "Please prioritise the highest-traffic pages first." },
            { taskId: t.id, authorId: assignee.id, body: "On it — will share the before/after sheet by tomorrow.", isWorkNote: true },
          ],
        });
      }
      if (status === "UNDER_REVIEW") {
        await db.notification.create({ data: { userId: c.managerId, companyId: company.id, type: "TASK_SUBMITTED", title: `Approval requested: ${title}`, body: `Submitted by ${assignee.fullName}`, link: `/tasks/${t.id}` } });
      }
      if (i < 2) {
        await db.notification.create({ data: { userId: assignee.id, companyId: company.id, type: "TASK_ASSIGNED", title: `New task: ${title}`, body: `Assigned by ${c.managerId === m1.id ? m1.fullName : m2.fullName}`, link: `/tasks/${t.id}` } });
      }
    }
    await db.activityLog.create({ data: { userId: admin.id, action: "company.create", entityType: "Company", entityId: company.id, companyId: company.id, summary: `Created company ${company.name}`, createdAt: day(-90) } });
    n++;
  }

  console.log(`Seeded: ${await db.user.count()} users, ${await db.company.count()} companies, ${await db.project.count()} projects, ${await db.task.count()} tasks.`);
  console.log(`Demo password for all seeded accounts: see README (SEED_PASSWORD env overrides it).`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());

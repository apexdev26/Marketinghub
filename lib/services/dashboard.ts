import "server-only";
import { addDays, format, startOfDay, subDays } from "date-fns";
import type { Prisma, TaskStatus } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { companyWhere, getScope, projectWhere, taskWhere } from "@/lib/auth/scope";
import { taskListInclude } from "./tasks";
import { addDaysKey, todayKey } from "@/lib/utils";

const OPEN: TaskStatus[] = ["NOT_STARTED", "IN_PROGRESS", "UNDER_REVIEW", "REVISION_REQUIRED"];

export async function getDashboard(user: SessionUser, companyId?: string) {
  const scope = await getScope(user);
  const now = new Date();
  const todayDay = todayKey(now);
  // Team members' dashboard is about their own work: every task metric is limited to tasks assigned to them.
  const tw: Prisma.TaskWhereInput = {
    AND: [taskWhere(scope), ...(companyId ? [{ companyId }] : []), ...(scope.role === "MEMBER" ? [{ assigneeId: user.id }] : [])],
  };
  const cw: Prisma.CompanyWhereInput = { AND: [companyWhere(scope), ...(companyId ? [{ id: companyId }] : [])] };
  const pw: Prisma.ProjectWhereInput = { AND: [projectWhere(scope), ...(companyId ? [{ companyId }] : [])] };

  const [companies, websites, activeProjects, employees, byStatus, overdue, pendingApprovals, upcoming, recentActivity] = await Promise.all([
    db.company.count({ where: cw }),
    db.website.count({ where: { company: cw } }),
    db.project.count({ where: { ...pw, status: "ACTIVE" } }),
    db.user.count({
      where: {
        isActive: true,
        ...(scope.all && !companyId ? {} : { companyMemberships: { some: { companyId: companyId ? companyId : { in: scope.companyIds } } } }),
      },
    }),
    db.task.groupBy({ by: ["status"], where: tw, _count: true }),
    db.task.count({ where: { AND: [tw, { dueDate: { lt: todayDay }, status: { in: OPEN } }] } }),
    db.task.findMany({ where: { AND: [tw, { status: "UNDER_REVIEW" }] }, include: taskListInclude, orderBy: { submittedAt: "asc" }, take: 6 }),
    db.task.findMany({
      where: { AND: [tw, { dueDate: { gte: todayDay, lte: addDaysKey(todayDay, 7) }, status: { in: OPEN } }] },
      include: taskListInclude,
      orderBy: { dueDate: "asc" },
      take: 8,
    }),
    db.activityLog.findMany({
      where: scope.all ? (companyId ? { companyId } : {}) : scope.role === "MEMBER" ? { userId: user.id } : { companyId: companyId ? companyId : { in: scope.companyIds } },
      orderBy: { createdAt: "desc" },
      take: 8,
      include: { user: { select: { fullName: true } } },
    }),
  ]);

  const statusCount = Object.fromEntries(byStatus.map((s) => [s.status, s._count])) as Partial<Record<TaskStatus, number>>;
  const totalTasks = byStatus.reduce((a, s) => a + s._count, 0);

  // 14-day created vs completed trend
  const since = startOfDay(subDays(now, 13));
  const [created, completed] = await Promise.all([
    db.task.findMany({ where: { AND: [tw, { createdAt: { gte: since } }] }, select: { createdAt: true } }),
    db.task.findMany({ where: { AND: [tw, { completedAt: { gte: since } }] }, select: { completedAt: true } }),
  ]);
  const trend = Array.from({ length: 14 }, (_, i) => {
    const d = format(addDays(since, i), "yyyy-MM-dd");
    return {
      date: format(addDays(since, i), "dd MMM"),
      created: created.filter((t) => format(t.createdAt, "yyyy-MM-dd") === d).length,
      completed: completed.filter((t) => t.completedAt && format(t.completedAt, "yyyy-MM-dd") === d).length,
    };
  });

  // Company-wise performance (top 8)
  const companyRows = await db.company.findMany({ where: cw, select: { id: true, name: true }, orderBy: { name: "asc" }, take: 50 });
  const perCompany = await db.task.groupBy({ by: ["companyId", "status"], where: { AND: [tw, { companyId: { in: companyRows.map((c) => c.id) } }] }, _count: true });
  const companyPerformance = companyRows
    .map((c) => {
      const rows = perCompany.filter((r) => r.companyId === c.id);
      const total = rows.reduce((a, r) => a + r._count, 0);
      const done = rows.find((r) => r.status === "COMPLETED")?._count ?? 0;
      return { id: c.id, name: c.name, total, completed: done, open: total - done, rate: total ? Math.round((done / total) * 100) : 0 };
    })
    .filter((c) => c.total > 0)
    .sort((a, b) => b.total - a.total)
    .slice(0, 8);

  // Employee productivity (managers/admins)
  let productivity: { id: string; name: string; completed: number; open: number; overdue: number }[] = [];
  if (scope.role !== "MEMBER") {
    const [done, open, late] = await Promise.all([
      db.task.groupBy({ by: ["assigneeId"], where: { AND: [tw, { status: "COMPLETED", completedAt: { gte: subDays(now, 30) } }] }, _count: true }),
      db.task.groupBy({ by: ["assigneeId"], where: { AND: [tw, { status: { in: OPEN } }] }, _count: true }),
      db.task.groupBy({ by: ["assigneeId"], where: { AND: [tw, { status: { in: OPEN }, dueDate: { lt: todayDay } }] }, _count: true }),
    ]);
    const ids = [...new Set([...done, ...open].map((r) => r.assigneeId).filter((x): x is string => !!x))];
    const users = await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } });
    productivity = users
      .map((u) => ({
        id: u.id,
        name: u.fullName,
        completed: done.find((r) => r.assigneeId === u.id)?._count ?? 0,
        open: open.find((r) => r.assigneeId === u.id)?._count ?? 0,
        overdue: late.find((r) => r.assigneeId === u.id)?._count ?? 0,
      }))
      .sort((a, b) => b.completed - a.completed)
      .slice(0, 10);
  }

  // Projects progress
  const projects = await db.project.findMany({
    where: { ...pw, status: { in: ["ACTIVE", "PLANNING"] } },
    select: { id: true, name: true, deadline: true, status: true, company: { select: { name: true } } },
    orderBy: { deadline: { sort: "asc", nulls: "last" } },
    take: 6,
  });
  const projTasks = await db.task.groupBy({ by: ["projectId", "status"], where: { projectId: { in: projects.map((p) => p.id) } }, _count: true });
  const projectProgress = projects.map((p) => {
    const rows = projTasks.filter((r) => r.projectId === p.id);
    const total = rows.reduce((a, r) => a + r._count, 0);
    const done = rows.find((r) => r.status === "COMPLETED")?._count ?? 0;
    return { ...p, total, done, pct: total ? Math.round((done / total) * 100) : 0 };
  });

  // Member: today's tasks
  const today = scope.role === "MEMBER"
    ? await db.task.findMany({
        where: { assigneeId: user.id, status: { in: OPEN }, ...(companyId ? { companyId } : {}), OR: [{ dueDate: { lte: todayDay } }, { status: "IN_PROGRESS" }] },
        include: taskListInclude,
        orderBy: { dueDate: { sort: "asc", nulls: "last" } },
        take: 8,
      })
    : [];

  // Phase 2+ module counters (show real counts; zero until those modules hold data)
  const [backlinks, guestPosts, citations, aeoPrompts] = await Promise.all([
    db.backlink.count({ where: { company: cw, status: { in: ["PUBLISHED", "VERIFIED"] } } }),
    db.guestPost.count({ where: { company: cw, status: { in: ["PUBLISHED", "VERIFIED"] } } }),
    db.citation.count({ where: { company: cw } }),
    db.aeoPrompt.count({ where: { company: cw } }),
  ]);

  return {
    role: scope.role,
    counts: {
      companies,
      websites,
      activeProjects,
      employees,
      totalTasks,
      completed: statusCount.COMPLETED ?? 0,
      pending: (statusCount.NOT_STARTED ?? 0) + (statusCount.IN_PROGRESS ?? 0) + (statusCount.REVISION_REQUIRED ?? 0),
      inProgress: statusCount.IN_PROGRESS ?? 0,
      underReview: statusCount.UNDER_REVIEW ?? 0,
      overdue,
      backlinks,
      guestPosts,
      citations,
      aeoPrompts,
    },
    statusCount,
    trend,
    companyPerformance,
    productivity,
    projectProgress,
    pendingApprovals,
    upcoming,
    today,
    recentActivity,
  };
}

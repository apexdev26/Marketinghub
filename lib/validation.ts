import { z } from "zod";

export const optStr = (max = 500) =>
  z.preprocess((v) => (v === "" ? null : v), z.string().trim().max(max).nullable().optional());
/** Absolute http(s) URL only (rejects javascript:, data:, file:, etc.). */
export const httpUrl = (max = 2000) =>
  z.string().trim().url("Enter a valid URL (https://…)").max(max).refine((u) => /^https?:\/\//i.test(u), "Only http:// or https:// URLs are allowed");
export const optUrl = z.preprocess((v) => (v === "" ? null : v), httpUrl(2000).nullable().optional());
// NB: preprocessors map "" → null (clear the field) but keep undefined (field not sent = unchanged).
export const optDate = z.preprocess(
  (v) => (v === "" ? null : v),
  z
    .union([
      z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}/, "Use a valid date")
        .refine((s) => {
          const [y, m, d] = s.slice(0, 10).split("-").map(Number);
          const dt = new Date(Date.UTC(y, m - 1, d));
          return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
        }, "That date doesn't exist")
        // Calendar dates are stored as UTC midnight of the chosen day.
        .transform((s) => new Date(`${s.slice(0, 10)}T00:00:00.000Z`)),
      z.date(),
    ])
    .nullable()
    .optional(),
);
export const optNum = (min: number, max: number) =>
  z.preprocess((v) => (v === "" ? null : v === null || v === undefined ? v : Number(v)), z.number().min(min).max(max).nullable().optional());
export const strList = z.preprocess(
  (v) => (typeof v === "string" ? v.split(",").map((s) => s.trim()).filter(Boolean) : v),
  z.array(z.string().trim().min(1).max(200)).max(200).default([]),
);
export const optId = z.preprocess((v) => (v === "" ? null : v), z.string().min(1).nullable().optional());

export const password = z
  .string()
  .min(10, "Use at least 10 characters")
  .max(128)
  .regex(/[a-z]/, "Include a lowercase letter")
  .regex(/[A-Z]/, "Include an uppercase letter")
  .regex(/[0-9]/, "Include a number");

export const loginSchema = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) });
export const forgotSchema = z.object({ email: z.string().trim().toLowerCase().email() });
export const resetSchema = z.object({ token: z.string().min(10), password });
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1), newPassword: password });

export const companySchema = z.object({
  name: z.string().trim().min(2, "Company name is required").max(150),
  logoUrl: optUrl,
  businessCategory: optStr(120),
  website: optUrl,
  address: optStr(300),
  primaryContact: optStr(120),
  email: z.preprocess((v) => (v === "" ? null : v), z.string().email().nullable().optional()),
  phone: optStr(40),
  targetCountry: optStr(80),
  targetLocations: strList,
  marketingObjectives: optStr(2000),
  managerId: optId,
  isActive: z.boolean().optional(),
});

export const websiteSchema = z.object({
  name: z.string().trim().min(1).max(150),
  url: httpUrl(500),
  cms: optStr(60),
  isActive: z.boolean().optional(),
});

export const PROJECT_STATUSES = ["PLANNING", "ACTIVE", "ON_HOLD", "COMPLETED", "CANCELLED"] as const;
export const projectSchema = z.object({
  companyId: z.string().min(1),
  websiteId: optId,
  name: z.string().trim().min(2, "Project name is required").max(150),
  objectives: optStr(2000),
  targetKeywords: strList,
  targetLocations: strList,
  startDate: optDate,
  deadline: optDate,
  budget: optNum(0, 1e12),
  currency: z.string().trim().length(3).default("USD"),
  status: z.enum(PROJECT_STATUSES).default("PLANNING"),
  performanceTargets: optStr(2000),
  assigneeIds: z.array(z.string()).optional(),
});

export const ROLES = ["SUPER_ADMIN", "MANAGER", "MEMBER"] as const;
export const userSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email(),
  role: z.enum(ROLES),
  phone: optStr(40),
  designation: optStr(100),
  department: optStr(100),
  reportingManagerId: optId,
  joiningDate: optDate,
  avatarUrl: optUrl,
  isActive: z.boolean().optional(),
  companyIds: z.array(z.string()).optional(),
  password: z.preprocess((v) => (v === "" ? undefined : v), password.optional()),
});
export const profileSchema = userSchema.pick({ fullName: true, phone: true, avatarUrl: true });

export const TASK_STATUSES = ["NOT_STARTED", "IN_PROGRESS", "UNDER_REVIEW", "REVISION_REQUIRED", "COMPLETED"] as const;
export const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
export const TASK_CATEGORIES = [
  "On-Page SEO",
  "Off-Page SEO",
  "Backlinks",
  "Guest Posting",
  "Citations",
  "Keyword Research",
  "SEO Audit",
  "AEO",
  "Google Business Profile",
  "Social Media",
  "Paid Ads",
  "Content",
  "Analytics & Reporting",
  "Other",
] as const;

export const taskSchema = z.object({
  companyId: z.string().min(1, "Select a company"),
  projectId: optId,
  title: z.string().trim().min(3, "Title is required").max(200),
  description: optStr(10000),
  category: optStr(60),
  priority: z.enum(PRIORITIES).default("MEDIUM"),
  assigneeId: optId,
  reviewerId: optId,
  startDate: optDate,
  dueDate: optDate,
  estimatedHours: optNum(0, 10000),
  // Where the task came from (e.g. "gsc_opportunity" + query/page) — set when created from a report.
  sourceType: optStr(60),
  sourceId: optStr(500),
});

export const taskUpdateSchema = taskSchema.omit({ sourceType: true, sourceId: true }).partial().extend({
  status: z.enum(TASK_STATUSES).optional(),
  progress: z.coerce.number().int().min(0).max(100).optional(),
  actualHours: optNum(0, 10000),
});

export const reviewSchema = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  note: optStr(2000),
});

export const commentSchema = z.object({ body: z.string().trim().min(1).max(5000), isWorkNote: z.boolean().optional() });

export const credentialSchema = z.object({
  provider: z.string().min(1),
  companyId: optId,
  label: optStr(120),
  values: z.record(z.string().max(5000)),
});

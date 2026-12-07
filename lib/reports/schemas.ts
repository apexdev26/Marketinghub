import { z } from "zod";
import { optId, strList } from "@/lib/validation";
import { SECTION_KEYS } from "./catalogue";

export const scheduleSchema = z.object({
  name: z.string().trim().min(2).max(150),
  scopeType: z.enum(["company", "website", "project", "campaign", "employee", "all"]),
  companyId: optId,
  scopeId: z.string().trim().max(200).nullable().optional(),
  type: z.string().min(1).max(40),
  frequency: z.enum(["WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY", "CUSTOM"]),
  intervalDays: z.coerce.number().int().min(1).max(366).nullable().optional(),
  sections: z.array(z.enum(SECTION_KEYS as [string, ...string[]])).max(20).optional(),
  recipients: strList,
  formats: strList,
  aiSummary: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

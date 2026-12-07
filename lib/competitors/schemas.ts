import { z } from "zod";
import { optId, optStr, strList } from "@/lib/validation";

export const competitorFields = {
  websiteId: optId,
  name: z.string().trim().min(2).max(150),
  domain: z.string().trim().min(3).max(300),
  notes: optStr(5000),
  facebookPageId: optStr(30),
  facebookPageName: optStr(200),
  adSearchTerms: optStr(100),
  adCountries: strList.optional(),
  googleAdvertiserId: optStr(40),
  brandTerms: strList.optional(),
};

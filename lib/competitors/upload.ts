import "server-only";
import type { NextRequest } from "next/server";
import { badRequest } from "@/lib/errors";
import { parseUpload } from "@/lib/export";

/** Read a CSV/XLSX upload (call only after the caller is authorised). */
export async function readUploadRows(req: NextRequest) {
  if (Number(req.headers.get("content-length") ?? 0) > 11 * 1024 * 1024) throw badRequest("File is larger than 10 MB");
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File) || !/\.(csv|xlsx)$/i.test(file.name)) throw badRequest("Choose a .csv or .xlsx file");
  if (file.size > 10 * 1024 * 1024) throw badRequest("File is larger than 10 MB");
  try {
    return { rows: await parseUpload(file), dryRun: form.get("dryRun") === "1" };
  } catch {
    throw badRequest("Could not read the file. Make sure it is a valid CSV or .xlsx with a header row.");
  }
}

import { withApi, rateLimit, parseForm } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { badRequest, notFound } from "@/lib/errors";
import { assertSocialImport, importSocialMetrics, syncAccountNow } from "@/lib/social/accounts";
import { socialReport } from "@/lib/social/reports";
import { parseUpload } from "@/lib/export";

type P = { id: string; action: string };

/** GET /social/accounts/:id/report?range=… */
export const GET = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  if (params.action !== "report") throw notFound("Action");
  return socialReport(user, params.id, Object.fromEntries(req.nextUrl.searchParams));
});

export const POST = withApi<P>(async (req, { params }) => {
  const user = await requireUser();
  if (params.action === "sync") {
    await rateLimit(`ssync:${user.id}`, 30, 60 * 60_000);
    return syncAccountNow(user, params.id);
  }
  if (params.action === "import") {
    await assertSocialImport(user, params.id); // authorise before reading the body
    if (Number(req.headers.get("content-length") ?? 0) > 6 * 1024 * 1024) throw badRequest("File is larger than 5 MB");
    const form = await parseForm(req);
    const file = form.get("file");
    if (!(file instanceof File) || !/\.(csv|xlsx)$/i.test(file.name)) throw badRequest("Choose a .csv or .xlsx file");
    if (file.size > 5 * 1024 * 1024) throw badRequest("File is larger than 5 MB");
    let rows: Record<string, string>[];
    try {
      rows = await parseUpload(file);
    } catch {
      throw badRequest("Could not read the file. Make sure it is a valid CSV or .xlsx with a header row.");
    }
    return importSocialMetrics(user, params.id, rows, form.get("dryRun") === "1");
  }
  throw notFound("Action");
});

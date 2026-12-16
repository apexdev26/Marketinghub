import { z } from "zod";
import { withApi, parseBody, rateLimit } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { badRequest, notFound } from "@/lib/errors";
import { deleteIntegration } from "@/lib/services/integrations";
import { forgetSmtpConfig, sendMail } from "@/lib/mail";
import { postToSlack, slackWebhook } from "@/lib/integrations/slack";
import { audit } from "@/lib/services/audit";
import { getBranding } from "@/lib/branding";

export const DELETE = withApi<{ id: string }>(async (_req, { params }) => {
  await deleteIntegration(await requireUser("integration.manage"), params.id);
  return { ok: true };
});

/** POST /integrations/:id?action=test {to?} — send a test email (SMTP) or a test Slack message. */
export const POST = withApi<{ id: string }>(async (req, { params }) => {
  const user = await requireUser("integration.manage");
  if (req.nextUrl.searchParams.get("action") !== "test") throw notFound("Action");
  const i = await db.integration.findUnique({ where: { id: params.id } });
  if (!i) throw notFound("Integration");
  await rateLimit(`inttest:${user.id}`, 20, 60 * 60_000);
  if (i.provider === "smtp" || i.provider === "postmark") {
    const { to } = await parseBody(req, z.object({ to: z.string().trim().email().max(200).optional() }));
    forgetSmtpConfig();
    try {
      const { appName } = await getBranding();
      await sendMail(to ?? user.email, `${appName} test email`, `<p>Your email settings work — ${appName} can send email${i.provider === "postmark" ? " through Postmark" : ""}.</p>`, [], { via: i.provider === "postmark" ? "postmark" : "smtp" });
    } catch (e) {
      await db.integration.update({ where: { id: i.id }, data: { status: "ERROR", lastError: `${i.provider === "postmark" ? "Postmark" : "SMTP"}: ${(e as Error).message}`.slice(0, 500) } });
      throw badRequest(`The email couldn't be sent: ${(e as Error).message}`.slice(0, 300));
    }
    await db.integration.update({ where: { id: i.id }, data: { status: "CONNECTED", lastError: null, lastSyncedAt: new Date() } });
    await audit({ userId: user.id, action: "integration.test", entityType: "Integration", entityId: i.id, summary: `Sent a test email (${i.provider})` });
    return { ok: true, sentTo: to ?? user.email };
  }
  if (i.provider === "slack") {
    const url = await slackWebhook();
    if (!url) throw badRequest("Save a Slack incoming webhook URL first");
    await postToSlack(url, `:white_check_mark: ${(await getBranding()).appName} is connected — alerts will be posted to this channel.`);
    await audit({ userId: user.id, action: "integration.test", entityType: "Integration", entityId: i.id, summary: "Sent a Slack test message" });
    return { ok: true };
  }
  throw badRequest("This connection has no test");
});

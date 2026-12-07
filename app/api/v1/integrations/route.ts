import { withApi, parseBody } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { credentialSchema } from "@/lib/validation";
import { listIntegrations, saveCredentials } from "@/lib/services/integrations";
import { PROVIDERS } from "@/lib/integrations/registry";

export const GET = withApi(async () => {
  const user = await requireUser("integration.view");
  return { providers: PROVIDERS, connections: await listIntegrations(user) };
});

export const POST = withApi(async (req) => {
  const user = await requireUser("integration.manage");
  const i = await saveCredentials(user, await parseBody(req, credentialSchema));
  return { id: i.id, status: i.status };
});

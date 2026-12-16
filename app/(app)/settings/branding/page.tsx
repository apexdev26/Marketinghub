import { redirect } from "next/navigation";
import { requirePageUser } from "@/lib/auth/session";
import { DEFAULT_BRANDING, footerLine, getBranding, logoUrl } from "@/lib/branding";
import { PageHeader } from "@/components/ui";
import { BrandingForm } from "./branding-form";

export const metadata = { title: "Branding" };
export const dynamic = "force-dynamic";

export default async function BrandingPage() {
  const user = await requirePageUser();
  if (user.role !== "SUPER_ADMIN") redirect("/dashboard");
  const b = await getBranding();
  return (
    <>
      <PageHeader title="Branding" description="The product name, company, copyright and logo shown across the app, on the sign-in page, in page titles, emails (invitations, password resets, reports), PDF / Excel / Google Sheets exports, two-factor apps and Slack alerts." />
      <BrandingForm
        initial={{ appName: b.appName, companyName: b.companyName, copyrightText: b.copyrightText, footerText: b.footerText }}
        defaults={{ appName: DEFAULT_BRANDING.appName, companyName: DEFAULT_BRANDING.companyName, copyrightText: DEFAULT_BRANDING.copyrightText, footerText: DEFAULT_BRANDING.footerText }}
        logoUrl={logoUrl(b)}
        customLogo={!!b.logoKey}
        footerPreview={footerLine(b)}
      />
    </>
  );
}

import type { Metadata } from "next";
import "./globals.css";
import { ToastProvider } from "@/components/ui/client";
import { getBranding, logoUrl } from "@/lib/branding";

export const dynamic = "force-dynamic";

/** Title, description and favicon come from Settings → Branding. */
export async function generateMetadata(): Promise<Metadata> {
  const b = await getBranding();
  return {
    title: { default: b.appName, template: `%s · ${b.appName}` },
    description: `${b.appName} — digital marketing management by ${b.companyName}`,
    icons: { icon: logoUrl(b), apple: logoUrl(b) },
  };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" />
      </head>
      <body className="min-h-screen font-sans">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}

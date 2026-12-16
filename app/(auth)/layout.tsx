import { Bot, CheckCircle2, Globe2 } from "lucide-react";
import { footerLine, getBranding, logoUrl } from "@/lib/branding";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const b = await getBranding();
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden overflow-hidden bg-gradient-to-br from-brand-700 via-brand-600 to-violet-600 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="flex items-center gap-3 text-lg font-semibold">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logoUrl(b)} alt="" className="size-10 rounded-xl object-cover ring-2 ring-white/30" />
          {b.appName}
        </div>
        <div className="max-w-md space-y-6">
          <h2 className="text-3xl font-semibold leading-tight">One workspace for every client, campaign and channel.</h2>
          <ul className="space-y-3 text-sm text-white/85">
            {[
              [CheckCircle2, "Tasks, approvals and deliverables across all companies"],
              [Globe2, "SEO, AEO, Google, Meta and ads data in one place"],
              [Bot, "AI assistants with human approval before anything ships"],
            ].map(([Icon, t], i) => {
              const I = Icon as typeof CheckCircle2;
              return (
                <li key={i} className="flex items-center gap-3">
                  <I className="size-4 shrink-0" /> {t as string}
                </li>
              );
            })}
          </ul>
        </div>
        <div className="space-y-1 text-xs text-white/60">
          <p>Internal platform · Authorized personnel only</p>
          <p>{footerLine(b)}</p>
        </div>
        <div className="pointer-events-none absolute -right-24 -top-24 size-96 rounded-full bg-white/10 blur-3xl" />
      </div>
      <div className="flex flex-col items-center justify-center p-6">
        <div className="mb-8 flex items-center gap-3 text-lg font-semibold lg:hidden">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logoUrl(b)} alt="" className="size-10 rounded-xl object-cover ring-1 ring-line" />
          {b.appName}
        </div>
        <div className="w-full max-w-sm">{children}</div>
        <p className="mt-10 max-w-sm text-center text-xs text-muted lg:hidden">{footerLine(b)}</p>
      </div>
    </div>
  );
}

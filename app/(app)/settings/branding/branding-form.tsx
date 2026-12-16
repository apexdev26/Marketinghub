"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ImageUp, RotateCcw } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Button, Card, CardHeader, Field, Input } from "@/components/ui";
import { ConfirmButton, useToast } from "@/components/ui/client";

type Texts = { appName: string; companyName: string; copyrightText: string; footerText: string };

export function BrandingForm({ initial, defaults, logoUrl, customLogo, footerPreview }: { initial: Texts; defaults: Texts; logoUrl: string; customLogo: boolean; footerPreview: string }) {
  const router = useRouter();
  const toast = useToast();
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const year = new Date().getFullYear();
  const preview = v.footerText.replace(/\{year\}/g, String(year)).replace(/\{company\}/g, v.companyName);
  const set = (k: keyof Texts) => (e: React.ChangeEvent<HTMLInputElement>) => setV((s) => ({ ...s, [k]: e.target.value }));
  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try {
      await fn();
      toast("success", ok);
      router.refresh();
    } catch (e) {
      toast("error", (e as ClientApiError).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
      <Card>
        <CardHeader title="Names & legal text" description="Use {year} in the footer for the current year and {company} for the company name." />
        <form
          className="space-y-4 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            run("save", () => api("/api/v1/branding", { method: "PATCH", body: v }), "Branding saved");
          }}
        >
          <Field label="Web application name" required hint={`Shown in the sidebar, page titles, sign-in page and emails. Default: ${defaults.appName}`}>
            <Input value={v.appName} onChange={set("appName")} maxLength={60} required />
          </Field>
          <Field label="Company name" required hint={`Default: ${defaults.companyName}`}>
            <Input value={v.companyName} onChange={set("companyName")} maxLength={80} required />
          </Field>
          <Field label="Copyright text" required hint={`Default: ${defaults.copyrightText}`}>
            <Input value={v.copyrightText} onChange={set("copyrightText")} maxLength={300} required />
          </Field>
          <Field label="Footer" required hint={`Shown under every page, on the sign-in page and in emails. Default: ${defaults.footerText}`}>
            <Input value={v.footerText} onChange={set("footerText")} maxLength={300} required />
          </Field>
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
            Footer preview: <span className="font-medium text-slate-800">{preview}</span>
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <ConfirmButton
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-ink"
              title="Reset names and texts?"
              message={`Name, company, copyright and footer go back to the defaults (${defaults.appName} · ${defaults.companyName}). The logo isn't changed.`}
              confirmLabel="Reset"
              danger={false}
              onConfirm={() => run("reset", () => api("/api/v1/branding", { method: "PATCH", body: { reset: true } }).then(() => setV(defaults)), "Texts reset to defaults")}
            >
              <RotateCcw className="size-3.5" /> Reset to defaults
            </ConfirmButton>
            <Button loading={busy === "save"}>Save</Button>
          </div>
        </form>
      </Card>

      <Card>
        <CardHeader title="Logo" description="PNG, JPEG or WebP, up to 2 MB. A square image works best (shown at 32–40 px and as the browser tab icon)." />
        <div className="space-y-4 p-5">
          <div className="flex items-center gap-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={logoUrl} alt="Current logo" className="size-24 rounded-2xl object-cover ring-1 ring-line" />
            <div className="text-sm">
              <p className="font-medium">{customLogo ? "Uploaded logo" : "Default logo"}</p>
              <p className="text-xs text-muted">{footerPreview}</p>
            </div>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const form = new FormData();
              form.append("file", f);
              run("logo", () => api("/api/v1/branding/logo", { form }), "Logo updated");
              e.target.value = "";
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" loading={busy === "logo"} onClick={() => fileRef.current?.click()}>
              <ImageUp className="size-4" /> Upload logo
            </Button>
            {customLogo && (
              <ConfirmButton className="text-xs font-medium text-rose-600 hover:underline" title="Use the default logo?" message="The uploaded logo is removed and the default logo is shown again." confirmLabel="Use default" onConfirm={() => run("logo", () => api("/api/v1/branding/logo", { method: "DELETE" }), "Default logo restored")}>
                Use default logo
              </ConfirmButton>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}

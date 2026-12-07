"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Lightbulb } from "lucide-react";
import { api, ClientApiError } from "@/lib/client-api";
import { Badge, Button, Field, Input, Select, SourceBadge } from "@/components/ui";
import { Modal, useToast } from "@/components/ui/client";

type Sug = { keyword: string; searchVolume: number | null; cpc: number | null; difficulty: number | null; intent: string | null };
type Lookup = { companies: { id: string; name: string }[]; websites: { id: string; name: string }[] };

export function KeywordSuggestButton({ defaultCompanyId }: { defaultCompanyId?: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [companyId, setCompanyId] = useState(defaultCompanyId ?? "");
  const [websiteId, setWebsiteId] = useState("");
  const [seed, setSeed] = useState("");
  const [location, setLocation] = useState("");
  const [lookup, setLookup] = useState<Lookup>({ companies: [], websites: [] });
  const [items, setItems] = useState<Sug[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) api<Lookup>(`/api/v1/lookup${companyId ? `?companyId=${companyId}` : ""}`).then(setLookup);
  }, [open, companyId]);

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Lightbulb className="size-4" /> Discover keywords
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Keyword discovery" description="Long-tail & related keyword ideas with volume, CPC and difficulty from DataForSEO (live API data)." size="xl">
        <form
          className="grid gap-3 sm:grid-cols-[1fr_1fr_1.5fr_1fr_auto] sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy("search");
            setError("");
            setPicked([]);
            try {
              setItems(await api<Sug[]>(`/api/v1/seo/keywords/bulk/suggest?${new URLSearchParams({ companyId, seed, location })}`));
            } catch (err) {
              setError((err as ClientApiError).message);
              setItems(null);
            } finally {
              setBusy(null);
            }
          }}
        >
          <Field label="Company" required>
            <Select value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
              <option value="">Select…</option>
              {lookup.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label="Website">
            <Select value={websiteId} onChange={(e) => setWebsiteId(e.target.value)} disabled={!companyId}>
              <option value="">—</option>
              {lookup.websites.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          </Field>
          <Field label="Seed keyword" required>
            <Input value={seed} onChange={(e) => setSeed(e.target.value)} placeholder="e.g. emergency dentist" />
          </Field>
          <Field label="Location" hint="Default: company country">
            <Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="United Kingdom" />
          </Field>
          <Button loading={busy === "search"} disabled={!companyId || !seed.trim()}>Find ideas</Button>
        </form>
        {error && <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{error}</p>}
        {items && (
          <div className="mt-5">
            <div className="mb-2 flex items-center justify-between text-sm">
              <span className="flex items-center gap-2">{items.length} ideas <SourceBadge source="API" /></span>
              <Button
                size="sm"
                disabled={!picked.length}
                loading={busy === "add"}
                onClick={async () => {
                  setBusy("add");
                  try {
                    const r = await api<{ created: number }>("/api/v1/seo/keywords/bulk/add-many", { body: { companyId, websiteId: websiteId || null, location, keywords: items.filter((i) => picked.includes(i.keyword)) } });
                    toast("success", `Added ${r.created} keywords`);
                    setPicked([]);
                    router.refresh();
                  } catch (err) {
                    toast("error", (err as ClientApiError).message);
                  } finally {
                    setBusy(null);
                  }
                }}
              >
                Add {picked.length || ""} selected
              </Button>
            </div>
            <div className="max-h-[50vh] overflow-y-auto rounded-lg border border-line scrollbar-thin">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-50 text-[11px] uppercase text-muted">
                  <tr>
                    <th className="w-8 px-3 py-2"><input type="checkbox" className="accent-brand-600" checked={picked.length === items.length && items.length > 0} onChange={(e) => setPicked(e.target.checked ? items.map((i) => i.keyword) : [])} /></th>
                    <th className="px-3 py-2 text-left">Keyword</th>
                    <th className="px-3 py-2 text-right">Volume</th>
                    <th className="px-3 py-2 text-right">KD</th>
                    <th className="px-3 py-2 text-right">CPC</th>
                    <th className="px-3 py-2 text-left">Intent</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((i) => (
                    <tr key={i.keyword} className="border-t border-line/70">
                      <td className="px-3 py-1.5"><input type="checkbox" className="accent-brand-600" checked={picked.includes(i.keyword)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, i.keyword] : p.filter((x) => x !== i.keyword)))} /></td>
                      <td className="px-3 py-1.5">{i.keyword}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{i.searchVolume?.toLocaleString() ?? "—"}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{i.difficulty ?? "—"}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{i.cpc?.toFixed(2) ?? "—"}</td>
                      <td className="px-3 py-1.5">{i.intent ? <Badge>{i.intent}</Badge> : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

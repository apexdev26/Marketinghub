"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client-api";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { Modal } from "@/components/ui/client";
import { ApiForm } from "@/components/forms/api-form";
import { RESOURCES, type FieldDef, type ResourceKey } from "@/lib/seo/defs";
import { cn, humanize, toInputDate } from "@/lib/utils";

type Lookup = {
  companies: { id: string; name: string }[];
  projects: { id: string; name: string }[];
  websites: { id: string; name: string; url: string }[];
  members: { id: string; fullName: string; role: string }[];
};
type Site = { id: string; domain: string };
/* eslint-disable @typescript-eslint/no-explicit-any */
export type RecordValues = Record<string, any>;

export function RecordFormModal({ resource, open, onClose, initial, defaultCompanyId, currentUserId, isMember }: { resource: ResourceKey; open: boolean; onClose: () => void; initial?: RecordValues; defaultCompanyId?: string; currentUserId: string; isMember: boolean }) {
  const def = RESOURCES[resource];
  const editing = !!initial?.id;
  const [companyId, setCompanyId] = useState<string>(initial?.companyId ?? defaultCompanyId ?? "");
  const [lookup, setLookup] = useState<Lookup>({ companies: [], projects: [], websites: [], members: [] });
  const [sites, setSites] = useState<Site[]>([]);

  useEffect(() => {
    if (open) setCompanyId(initial?.companyId ?? defaultCompanyId ?? "");
  }, [open, initial?.companyId, defaultCompanyId]);
  useEffect(() => {
    if (!open || def.scope === "global") return;
    api<Lookup>(`/api/v1/lookup${companyId ? `?companyId=${companyId}` : ""}`).then(setLookup);
  }, [open, companyId, def.scope]);
  useEffect(() => {
    if (open && def.fields.some((f) => f.type === "site")) api<{ items: Site[] }>("/api/v1/seo/guest-sites?pageSize=100&sort=domain&dir=asc").then((r) => setSites(r.items));
  }, [open, def.fields]);

  const needsCompany = def.scope === "company" && def.model !== "seoPage";
  const fields = def.fields.filter((f) => !f.readOnly);

  const control = (f: FieldDef) => {
    const v = initial?.[f.key];
    const common = { name: f.key, required: f.required };
    switch (f.type) {
      case "textarea":
        return <Textarea {...common} rows={3} defaultValue={v ?? ""} />;
      case "int":
      case "number":
      case "money":
        return <Input {...common} type="number" step={f.type === "int" ? 1 : "any"} min={f.min} max={f.max} defaultValue={v ?? ""} />;
      case "date":
        return <Input {...common} type="date" defaultValue={toInputDate(v)} />;
      case "bool":
        return (
          <Select {...common} defaultValue={v == null ? (f.key === "isActive" ? "true" : "") : String(v)}>
            {f.key !== "isActive" && <option value="">Not checked</option>}
            <option value="true">Yes</option>
            <option value="false">No</option>
          </Select>
        );
      case "select":
        return (
          <Select {...common} defaultValue={v ?? (f.key === "status" ? f.options![0] : f.key === "linkType" ? "DOFOLLOW" : f.key === "priority" ? "MEDIUM" : "")}>
            {!f.required && !["status", "linkType", "priority"].includes(f.key) && <option value="">—</option>}
            {f.options!.map((o) => (
              <option key={o} value={o}>
                {/^[A-Z_]+$/.test(o) ? humanize(o) : o}
              </option>
            ))}
          </Select>
        );
      case "user": {
        const opts = isMember ? lookup.members.filter((m) => m.id === currentUserId) : lookup.members;
        return (
          <Select {...common} defaultValue={v ?? ""} key={`u-${companyId}-${lookup.members.length}`} disabled={def.scope === "company" && !companyId}>
            <option value="">Unassigned</option>
            {v && !opts.some((m) => m.id === v) && <option value={v}>{initial?.assignee?.fullName ?? "Current assignee"}</option>}
            {opts.map((m) => (
              <option key={m.id} value={m.id}>
                {m.fullName}
              </option>
            ))}
          </Select>
        );
      }
      case "project":
        return (
          <Select {...common} defaultValue={v ?? ""} key={`p-${companyId}-${lookup.projects.length}`} disabled={!companyId}>
            <option value="">—</option>
            {v && !lookup.projects.some((p) => p.id === v) && <option value={v}>{initial?.project?.name ?? "Current project"}</option>}
            {lookup.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        );
      case "website":
        return (
          <Select {...common} defaultValue={v ?? (lookup.websites.length === 1 ? lookup.websites[0].id : "")} key={`w-${companyId}-${lookup.websites.length}`} disabled={!companyId || (editing && def.model === "seoPage")}>
            <option value="">{f.required ? "Select website…" : "—"}</option>
            {v && !lookup.websites.some((w) => w.id === v) && <option value={v}>{initial?.website?.url ?? "Current website"}</option>}
            {lookup.websites.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name} ({w.url.replace(/^https?:\/\//, "")})
              </option>
            ))}
          </Select>
        );
      case "site":
        return (
          <Select {...common} defaultValue={v ?? ""} key={`s-${sites.length}`}>
            <option value="">Select publisher…</option>
            {v && !sites.some((s) => s.id === v) && <option value={v}>{initial?.site?.domain ?? "Current site"}</option>}
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.domain}
              </option>
            ))}
          </Select>
        );
      default:
        return <Input {...common} type={f.type === "url" ? "url" : f.type === "email" ? "email" : "text"} defaultValue={v ?? ""} placeholder={f.type === "url" ? "https://" : undefined} />;
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={`${editing ? "Edit" : "Add"} ${def.singular}`} size="lg">
      <ApiForm
        key={`${initial?.id ?? "new"}-${open}`}
        url={editing ? `/api/v1/seo/${resource}/${initial!.id}` : `/api/v1/seo/${resource}`}
        method={editing ? "PATCH" : "POST"}
        successMessage={editing ? "Saved" : `${def.singular[0].toUpperCase()}${def.singular.slice(1)} added`}
        transform={(d) => {
          const out: Record<string, unknown> = {};
          for (const f of fields) {
            if (!(f.key in d)) continue;
            const v = d[f.key];
            out[f.key] = f.type === "bool" ? (v === "true" ? true : v === "false" ? false : null) : v;
          }
          if (needsCompany && !editing) out.companyId = companyId;
          return out;
        }}
        onSuccess={onClose}
        footer={(busy) => (
          <div className="mt-6 flex justify-end gap-2 border-t border-line pt-4">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button loading={busy}>{editing ? "Save changes" : `Add ${def.singular}`}</Button>
          </div>
        )}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {def.scope === "company" && (
            <Field label="Company" required>
              <Select value={companyId} onChange={(e) => setCompanyId(e.target.value)} disabled={editing}>
                <option value="">Select company…</option>
                {(lookup.companies.length ? lookup.companies : initial?.company ? [initial.company] : []).map((c: { id: string; name: string }) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {fields.map((f) => (
            <Field key={f.key} label={f.label} required={f.required} hint={f.help} className={cn((f.wide || f.type === "textarea") && "sm:col-span-2")}>
              {control(f)}
            </Field>
          ))}
        </div>
        {def.model === "guestPostSite" && <p className="mt-3 text-xs text-muted">Traffic figures are always displayed as estimates. Authority scores should note their provider (e.g. DR from Ahrefs).</p>}
      </ApiForm>
    </Modal>
  );
}

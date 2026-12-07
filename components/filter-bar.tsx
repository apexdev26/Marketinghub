"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useRef, type ReactNode } from "react";
import { Search, X } from "lucide-react";

/**
 * URL-driven filters: any <select> change or search submit updates the query
 * string (resetting page), so lists stay server-rendered and shareable.
 */
export function FilterBar({ children, searchPlaceholder = "Search…", keep = [] }: { children?: ReactNode; searchPlaceholder?: string; keep?: string[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const ref = useRef<HTMLFormElement>(null);

  const apply = () => {
    const form = ref.current!;
    const p = new URLSearchParams();
    keep.forEach((k) => sp.get(k) && p.set(k, sp.get(k)!));
    new FormData(form).forEach((v, k) => {
      if (typeof v === "string" && v) p.set(k, v);
    });
    router.push(`${pathname}${p.toString() ? `?${p}` : ""}`);
  };
  const hasFilters = [...sp.keys()].some((k) => !["page", ...keep].includes(k));

  return (
    <form
      ref={ref}
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
      onChange={(e) => {
        if ((e.target as HTMLElement).tagName === "SELECT") apply();
      }}
      className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3"
    >
      <div className="relative min-w-[200px] flex-1">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
        <input name="q" defaultValue={sp.get("q") ?? ""} placeholder={searchPlaceholder} className="h-9 w-full rounded-lg border border-line bg-white pl-8 pr-3 text-sm shadow-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20" />
      </div>
      {children}
      {hasFilters && (
        <button type="button" onClick={() => router.push(`${pathname}${keep.length ? `?${keep.filter((k) => sp.get(k)).map((k) => `${k}=${sp.get(k)}`).join("&")}` : ""}`)} className="flex h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-slate-500 hover:bg-slate-100">
          <X className="size-3.5" /> Clear
        </button>
      )}
    </form>
  );
}

export function FilterSelect({ name, value, options, placeholder, placeholderValue = "" }: { name: string; value?: string; options: { value: string; label: string }[]; placeholder: string; placeholderValue?: string }) {
  // A URL value not in the list (e.g. a hand-edited link) is still shown, so changing another filter keeps it.
  const opts = value && value !== placeholderValue && !options.some((o) => o.value === value) ? [{ value, label: value.replace(/_/g, " ").toLowerCase() }, ...options] : options;
  return (
    <select name={name} defaultValue={value ?? placeholderValue} key={value} className="h-9 max-w-[180px] rounded-lg border border-line bg-white px-2.5 pr-7 text-sm shadow-sm focus:border-brand-500 focus:outline-none">
      <option value={placeholderValue}>{placeholder}</option>
      {opts.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

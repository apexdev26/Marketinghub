"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";
import type { UserRole } from "@prisma/client";
import { cn } from "@/lib/utils";
import { NAV } from "./nav";
import { ICONS } from "./icons";

export function Sidebar({ role, open, onClose, brand }: { role: UserRole; open: boolean; onClose: () => void; brand: { appName: string; logoUrl: string } }) {
  const pathname = usePathname();
  return (
    <>
      <div className={cn("fixed inset-0 z-40 bg-slate-900/40 lg:hidden", open ? "block" : "hidden")} onClick={onClose} />
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-line bg-white transition-transform lg:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="flex h-14 items-center justify-between border-b border-line px-5">
          <Link href="/dashboard" className="flex min-w-0 items-center gap-2 font-semibold text-ink" title={brand.appName}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={brand.logoUrl} alt="" className="size-8 shrink-0 rounded-lg object-cover ring-1 ring-line" />
            <span className="truncate">{brand.appName}</span>
          </Link>
          <button className="rounded p-1 text-slate-500 lg:hidden" onClick={onClose} aria-label="Close menu">
            <X className="size-4" />
          </button>
        </div>
        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4 scrollbar-thin">
          {NAV.map((section, i) => {
            const items = section.items.filter((it) => !it.roles || it.roles.includes(role));
            if (!items.length) return null;
            return (
              <div key={i}>
                {section.title && <p className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-wider text-slate-400">{section.title}</p>}
                <ul className="space-y-0.5">
                  {items.map((it) => {
                    const Icon = ICONS[it.icon];
                    const active = pathname === it.href || (!it.exact && pathname.startsWith(it.href + "/")) || (it.href === "/seo/guest-posts" && pathname.startsWith("/seo/guest-sites"));
                    return (
                      <li key={it.href}>
                        <Link
                          href={it.href}
                          onClick={onClose}
                          className={cn(
                            "flex items-center gap-2.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors",
                            active ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-50 hover:text-ink",
                          )}
                        >
                          <Icon className={cn("size-4", active ? "text-brand-600" : "text-slate-400")} />
                          <span className="flex-1 truncate">{it.label}</span>
                          {it.phase && <span className="rounded bg-slate-100 px-1.5 text-[9px] font-semibold text-slate-500">P{it.phase}</span>}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>
      </aside>
    </>
  );
}

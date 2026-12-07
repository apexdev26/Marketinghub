"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Bell, Building2, Check, ChevronDown, LogOut, Menu, Search, UserRound } from "lucide-react";
import type { Notification } from "@prisma/client";
import { api } from "@/lib/client-api";
import { cn, timeAgo } from "@/lib/utils";
import { Avatar } from "@/components/ui";

function useClickOutside(ref: React.RefObject<HTMLElement | null>, onOut: () => void) {
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onOut();
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [ref, onOut]);
}

function CompanySelector({ companies, activeId }: { companies: { id: string; name: string }[]; activeId?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, () => setOpen(false));
  const active = companies.find((c) => c.id === activeId);
  const choose = (id?: string) => {
    document.cookie = id ? `mh_company=${id}; path=/; max-age=31536000; samesite=lax` : "mh_company=; path=/; max-age=0";
    setOpen(false);
    router.refresh();
  };
  const shown = companies.filter((c) => c.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="flex h-9 max-w-[220px] items-center gap-2 rounded-lg border border-line bg-white px-3 text-sm shadow-sm hover:bg-slate-50">
        <Building2 className="size-4 shrink-0 text-slate-400" />
        <span className="truncate font-medium">{active?.name ?? "All companies"}</span>
        <ChevronDown className="size-3.5 shrink-0 text-slate-400" />
      </button>
      {open && (
        <div className="absolute left-0 top-11 z-50 w-72 rounded-xl border border-line bg-white p-1.5 shadow-xl">
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search companies…" className="mb-1 h-8 w-full rounded-md border border-line px-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/20" />
          <div className="max-h-72 overflow-y-auto scrollbar-thin">
            <button onClick={() => choose()} className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-slate-50">
              All companies {!activeId && <Check className="size-3.5 text-brand-600" />}
            </button>
            {shown.map((c) => (
              <button key={c.id} onClick={() => choose(c.id)} className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-slate-50">
                <span className="truncate">{c.name}</span>
                {c.id === activeId && <Check className="size-3.5 text-brand-600" />}
              </button>
            ))}
            {!shown.length && <p className="px-2.5 py-3 text-center text-xs text-muted">No companies found</p>}
          </div>
        </div>
      )}
    </div>
  );
}

function NotificationBell({ initialUnread }: { initialUnread: number }) {
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(initialUnread);
  const [items, setItems] = useState<Notification[] | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, () => setOpen(false));

  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible")
        api<{ unread: number }>("/api/v1/notifications?pageSize=5").then((r) => setUnread(r.unread)).catch(() => {});
    }, 60_000);
    return () => clearInterval(t);
  }, []);

  const load = () => api<{ items: Notification[]; unread: number }>("/api/v1/notifications?pageSize=8").then((r) => {
    setItems(r.items);
    setUnread(r.unread);
  });

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => {
          setOpen((o) => !o);
          if (!open) load();
        }}
        className="relative rounded-lg p-2 text-slate-500 hover:bg-slate-100"
        aria-label="Notifications"
      >
        <Bell className="size-5" />
        {unread > 0 && <span className="absolute right-1 top-1 flex min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-semibold text-white">{unread > 99 ? "99+" : unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 top-11 z-50 w-[min(360px,calc(100vw-2rem))] rounded-xl border border-line bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <span className="text-sm font-semibold">Notifications</span>
            {unread > 0 && (
              <button className="text-xs font-medium text-brand-600 hover:underline" onClick={() => api("/api/v1/notifications", { method: "PATCH", body: { all: true } }).then(load)}>
                Mark all read
              </button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto scrollbar-thin">
            {items === null && <p className="p-6 text-center text-xs text-muted">Loading…</p>}
            {items?.length === 0 && <p className="p-6 text-center text-xs text-muted">You&apos;re all caught up.</p>}
            {items?.map((n) => (
              <Link
                key={n.id}
                href={n.link ?? "/notifications"}
                onClick={() => {
                  setOpen(false);
                  if (!n.readAt) api("/api/v1/notifications", { method: "PATCH", body: { ids: [n.id] } }).then(() => setUnread((u) => Math.max(0, u - 1)));
                }}
                className={cn("block border-b border-line/60 px-4 py-2.5 hover:bg-slate-50", !n.readAt && "bg-brand-50/40")}
              >
                <p className="flex items-start gap-2 text-sm">
                  {!n.readAt && <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-brand-600" />}
                  <span className="line-clamp-2">{n.title}</span>
                </p>
                {n.body && <p className="mt-0.5 line-clamp-1 text-xs text-muted">{n.body}</p>}
                <p className="mt-0.5 text-[11px] text-slate-400">{timeAgo(n.createdAt)}</p>
              </Link>
            ))}
          </div>
          <Link href="/notifications" onClick={() => setOpen(false)} className="block border-t border-line px-4 py-2 text-center text-xs font-medium text-brand-600 hover:bg-slate-50">
            View all
          </Link>
        </div>
      )}
    </div>
  );
}

function UserMenu({ user }: { user: { fullName: string; email: string; avatarUrl: string | null; roleLabel: string } }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, () => setOpen(false));
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-2 rounded-lg p-1 pr-2 hover:bg-slate-100">
        <Avatar name={user.fullName} src={user.avatarUrl} size={30} />
        <span className="hidden text-left md:block">
          <span className="block text-sm font-medium leading-tight">{user.fullName}</span>
          <span className="block text-[11px] leading-tight text-muted">{user.roleLabel}</span>
        </span>
        <ChevronDown className="hidden size-3.5 text-slate-400 md:block" />
      </button>
      {open && (
        <div className="absolute right-0 top-11 z-50 w-56 rounded-xl border border-line bg-white p-1.5 shadow-xl">
          <div className="border-b border-line px-2.5 pb-2 pt-1">
            <p className="truncate text-sm font-medium">{user.fullName}</p>
            <p className="truncate text-xs text-muted">{user.email}</p>
          </div>
          <Link href="/profile" onClick={() => setOpen(false)} className="mt-1 flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm hover:bg-slate-50">
            <UserRound className="size-4 text-slate-400" /> My profile
          </Link>
          <button
            onClick={async () => {
              await api("/api/v1/auth/logout", { method: "POST" });
              window.location.href = "/login";
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm text-rose-600 hover:bg-rose-50"
          >
            <LogOut className="size-4" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

export function Topbar(props: {
  onMenu: () => void;
  companies: { id: string; name: string }[];
  activeCompanyId?: string;
  unread: number;
  user: { fullName: string; email: string; avatarUrl: string | null; roleLabel: string };
}) {
  const router = useRouter();
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-white/90 px-4 backdrop-blur lg:px-6">
      <button className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 lg:hidden" onClick={props.onMenu} aria-label="Open menu">
        <Menu className="size-5" />
      </button>
      <CompanySelector companies={props.companies} activeId={props.activeCompanyId} />
      <form
        className="relative hidden max-w-md flex-1 md:block"
        onSubmit={(e) => {
          e.preventDefault();
          const q = new FormData(e.currentTarget).get("q") as string;
          if (q.trim()) router.push(`/search?q=${encodeURIComponent(q.trim())}`);
        }}
      >
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
        <input name="q" placeholder="Search tasks, projects, companies, people…" className="h-9 w-full rounded-lg border border-line bg-slate-50 pl-9 pr-3 text-sm focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20" />
      </form>
      <div className="ml-auto flex items-center gap-1">
        <Link href="/search" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 md:hidden" aria-label="Search">
          <Search className="size-5" />
        </Link>
        <NotificationBell initialUnread={props.unread} />
        <UserMenu user={props.user} />
      </div>
    </header>
  );
}

"use client";

import { useState, type ReactNode } from "react";
import type { UserRole } from "@prisma/client";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";

export function AppShell(props: {
  children: ReactNode;
  role: UserRole;
  companies: { id: string; name: string }[];
  activeCompanyId?: string;
  unread: number;
  user: { fullName: string; email: string; avatarUrl: string | null; roleLabel: string };
  brand: { appName: string; logoUrl: string; footer: string };
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="min-h-screen">
      <Sidebar role={props.role} open={open} onClose={() => setOpen(false)} brand={props.brand} />
      <div className="lg:pl-64">
        <Topbar onMenu={() => setOpen(true)} companies={props.companies} activeCompanyId={props.activeCompanyId} unread={props.unread} user={props.user} />
        <main className="mx-auto max-w-[1400px] px-4 py-6 lg:px-8 lg:py-8">{props.children}</main>
        <footer className="mx-auto max-w-[1400px] border-t border-line px-4 py-4 text-xs text-muted lg:px-8">{props.brand.footer}</footer>
      </div>
    </div>
  );
}

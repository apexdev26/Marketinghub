import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { cn, humanize, initials } from "@/lib/utils";

// ── Buttons ──
const btnVariants = {
  primary: "bg-brand-600 text-white hover:bg-brand-700 shadow-sm",
  secondary: "bg-white text-ink border border-line hover:bg-slate-50 shadow-sm",
  ghost: "text-slate-600 hover:bg-slate-100",
  danger: "bg-rose-600 text-white hover:bg-rose-700 shadow-sm",
  success: "bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm",
};
const btnSizes = { sm: "h-8 px-3 text-xs", md: "h-9 px-4 text-sm", lg: "h-11 px-5 text-sm" };
export type ButtonProps = ComponentProps<"button"> & { variant?: keyof typeof btnVariants; size?: keyof typeof btnSizes; loading?: boolean };

export function buttonClass(variant: keyof typeof btnVariants = "primary", size: keyof typeof btnSizes = "md", className?: string) {
  return cn(
    "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap",
    btnVariants[variant],
    btnSizes[size],
    className,
  );
}

export function Button({ variant = "primary", size = "md", loading, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button className={buttonClass(variant, size, className)} disabled={disabled || loading} {...rest}>
      {loading && <span className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />}
      {children}
    </button>
  );
}

export function LinkButton({ href, variant = "primary", size = "md", className, children, ...rest }: ComponentProps<typeof Link> & { variant?: keyof typeof btnVariants; size?: keyof typeof btnSizes }) {
  return (
    <Link href={href} className={buttonClass(variant, size, className)} {...rest}>
      {children}
    </Link>
  );
}

// ── Form controls ──
const fieldBase =
  "w-full rounded-lg border border-line bg-white px-3 text-sm text-ink placeholder:text-slate-400 shadow-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 disabled:bg-slate-50";

export const Input = ({ className, ...p }: ComponentProps<"input">) => <input className={cn(fieldBase, "h-9", className)} {...p} />;
export const Textarea = ({ className, ...p }: ComponentProps<"textarea">) => <textarea className={cn(fieldBase, "py-2 min-h-20", className)} {...p} />;
export const Select = ({ className, ...p }: ComponentProps<"select">) => <select className={cn(fieldBase, "h-9 pr-8", className)} {...p} />;

export function Field({ label, error, hint, children, className, required }: { label: string; error?: string; hint?: string; children: ReactNode; className?: string; required?: boolean }) {
  return (
    <label className={cn("block space-y-1.5", className)}>
      <span className="text-xs font-medium text-slate-700">
        {label}
        {required && <span className="text-rose-500"> *</span>}
      </span>
      {children}
      {error ? <span className="block text-xs text-rose-600">{error}</span> : hint ? <span className="block text-xs text-muted">{hint}</span> : null}
    </label>
  );
}

// ── Layout ──
export function Card({ className, children, ...rest }: ComponentProps<"div">) {
  return (
    <div className={cn("rounded-xl border border-line bg-white shadow-card", className)} {...rest}>
      {children}
    </div>
  );
}

export function CardHeader({ title, description, action, className }: { title: ReactNode; description?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-start justify-between gap-4 border-b border-line px-5 py-4", className)}>
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function PageHeader({ title, description, actions, breadcrumb }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; breadcrumb?: { label: string; href?: string }[] }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {breadcrumb && (
          <nav className="mb-1 flex flex-wrap items-center gap-1 text-xs text-muted">
            {breadcrumb.map((b, i) => (
              <span key={i} className="flex items-center gap-1">
                {i > 0 && <span>/</span>}
                {b.href ? <Link className="hover:text-brand-600" href={b.href}>{b.label}</Link> : <span>{b.label}</span>}
              </span>
            ))}
          </nav>
        )}
        <h1 className="truncate text-xl font-semibold tracking-tight text-ink sm:text-2xl">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

// ── Badges ──
const tones = {
  slate: "bg-slate-100 text-slate-700 ring-slate-200",
  blue: "bg-sky-50 text-sky-700 ring-sky-200",
  indigo: "bg-brand-50 text-brand-700 ring-brand-200",
  amber: "bg-amber-50 text-amber-800 ring-amber-200",
  green: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  red: "bg-rose-50 text-rose-700 ring-rose-200",
  violet: "bg-violet-50 text-violet-700 ring-violet-200",
};
export type Tone = keyof typeof tones;
export function Badge({ tone = "slate", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={cn("inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset whitespace-nowrap", tones[tone], className)}>{children}</span>;
}

const STATUS_TONE: Record<string, Tone> = {
  NOT_STARTED: "slate",
  IN_PROGRESS: "blue",
  UNDER_REVIEW: "violet",
  REVISION_REQUIRED: "amber",
  COMPLETED: "green",
  PLANNING: "slate",
  ACTIVE: "green",
  ON_HOLD: "amber",
  CANCELLED: "red",
  CONNECTED: "green",
  NOT_CONFIGURED: "slate",
  ERROR: "red",
  EXPIRED: "amber",
  DISCONNECTED: "slate",
  // social posts
  DRAFT: "slate",
  PENDING_APPROVAL: "violet",
  REJECTED: "amber",
  APPROVED: "blue",
  SCHEDULED: "indigo",
  PUBLISHING: "blue",
  PUBLISHED: "green",
  FAILED: "red",
  // ad delivery
  ENABLED: "green",
  PAUSED: "slate",
  REMOVED: "slate",
  ARCHIVED: "slate",
  DELETED: "slate",
};
export const StatusBadge = ({ status }: { status: string }) => <Badge tone={STATUS_TONE[status] ?? "slate"}>{humanize(status)}</Badge>;

const PRIORITY_TONE: Record<string, Tone> = { LOW: "slate", MEDIUM: "blue", HIGH: "amber", URGENT: "red" };
export const PriorityBadge = ({ priority }: { priority: string }) => <Badge tone={PRIORITY_TONE[priority]}>{humanize(priority)}</Badge>;

const ROLE_TONE: Record<string, Tone> = { SUPER_ADMIN: "violet", MANAGER: "indigo", MEMBER: "slate" };
const ROLE_TEXT: Record<string, string> = { SUPER_ADMIN: "Super Admin", MANAGER: "Manager", MEMBER: "Team Member" };
export const RoleBadge = ({ role }: { role: string }) => <Badge tone={ROLE_TONE[role]}>{ROLE_TEXT[role]}</Badge>;

/** Data provenance label — required wherever metrics are shown. */
export function SourceBadge({ source }: { source: "API" | "MANUAL" | "ESTIMATE" }) {
  const map = { API: { tone: "green" as Tone, text: "Live API" }, MANUAL: { tone: "blue" as Tone, text: "Manual entry" }, ESTIMATE: { tone: "amber" as Tone, text: "Estimate" } };
  return <Badge tone={map[source].tone}>{map[source].text}</Badge>;
}

// ── Avatar ──
const avatarColors = ["bg-indigo-500", "bg-sky-500", "bg-emerald-500", "bg-amber-500", "bg-rose-500", "bg-violet-500", "bg-teal-500"];
export function Avatar({ name, src, size = 28, className }: { name: string; src?: string | null; size?: number; className?: string }) {
  const color = avatarColors[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % avatarColors.length];
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={name} width={size} height={size} className={cn("rounded-full object-cover ring-2 ring-white", className)} style={{ width: size, height: size }} />
  ) : (
    <span className={cn("inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white ring-2 ring-white", color, className)} style={{ width: size, height: size, fontSize: size * 0.38 }} title={name}>
      {initials(name)}
    </span>
  );
}

export function AvatarStack({ users, max = 4 }: { users: { id: string; fullName: string; avatarUrl?: string | null }[]; max?: number }) {
  return (
    <div className="flex -space-x-2">
      {users.slice(0, max).map((u) => <Avatar key={u.id} name={u.fullName} src={u.avatarUrl} size={26} />)}
      {users.length > max && <span className="inline-flex size-[26px] items-center justify-center rounded-full bg-slate-200 text-[10px] font-semibold text-slate-600 ring-2 ring-white">+{users.length - max}</span>}
    </div>
  );
}

// ── Table ──
export function Table({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("overflow-x-auto scrollbar-thin", className)}>
      <table className="w-full min-w-[640px] text-sm">{children}</table>
    </div>
  );
}
export const Th = ({ className, ...p }: ComponentProps<"th">) => <th className={cn("border-b border-line bg-slate-50/70 px-4 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-muted", className)} {...p} />;
export const Td = ({ className, ...p }: ComponentProps<"td">) => <td className={cn("border-b border-line/70 px-4 py-3 align-middle", className)} {...p} />;

// ── Empty / progress ──
export function EmptyState({ icon, title, description, action }: { icon?: ReactNode; title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      {icon && <div className="mb-3 rounded-full bg-brand-50 p-3 text-brand-600">{icon}</div>}
      <p className="text-sm font-semibold text-ink">{title}</p>
      {description && <p className="mt-1 max-w-sm text-sm text-muted">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Progress({ value, className }: { value: number; className?: string }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-slate-100", className)}>
      <div className={cn("h-full rounded-full", v >= 100 ? "bg-emerald-500" : "bg-brand-500")} style={{ width: `${v}%` }} />
    </div>
  );
}

// ── Pagination (link based) ──
export function Pagination({ page, pageSize, total, hrefFor }: { page: number; pageSize: number; total: number; hrefFor: (p: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total ? (page - 1) * pageSize + 1 : 0;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3 text-xs text-muted">
      <span>
        {from}–{to} of {total}
      </span>
      <div className="flex items-center gap-1">
        <Link aria-disabled={page <= 1} className={cn(buttonClass("secondary", "sm"), page <= 1 && "pointer-events-none opacity-40")} href={hrefFor(page - 1)}>
          Previous
        </Link>
        <span className="px-2">
          Page {page} / {pages}
        </span>
        <Link aria-disabled={page >= pages} className={cn(buttonClass("secondary", "sm"), page >= pages && "pointer-events-none opacity-40")} href={hrefFor(page + 1)}>
          Next
        </Link>
      </div>
    </div>
  );
}

// ── Tabs (link based) ──
export function Tabs({ tabs, active }: { tabs: { key: string; label: string; href: string; count?: number }[]; active: string }) {
  return (
    <div className="mb-5 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line scrollbar-thin">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          className={cn("-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors", t.key === active ? "border-brand-600 text-brand-700" : "border-transparent text-muted hover:text-ink")}
        >
          {t.label}
          {t.count !== undefined && <span className="rounded-full bg-slate-100 px-1.5 text-[10px] text-slate-600">{t.count}</span>}
        </Link>
      ))}
    </div>
  );
}

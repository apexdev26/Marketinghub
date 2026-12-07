"use client";

export class ClientApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public fields?: Record<string, string[]>,
  ) {
    super(message);
  }
}

export async function api<T = unknown>(url: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const res = await fetch(url, {
    method: opts.method ?? (opts.body || opts.form ? "POST" : "GET"),
    headers: opts.form ? undefined : opts.body ? { "Content-Type": "application/json" } : undefined,
    body: opts.form ?? (opts.body ? JSON.stringify(opts.body) : undefined),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined" && !url.includes("/auth/")) window.location.href = "/login";
    throw new ClientApiError(data.error ?? "Request failed", res.status, data.details);
  }
  return data as T;
}

/** Read a <form> into a plain object; checkboxes → boolean, multi-selects → arrays. */
export function formToObject(form: HTMLFormElement) {
  const out: Record<string, unknown> = {};
  const fd = new FormData(form);
  const multi = new Set<string>();
  for (const el of Array.from(form.elements) as HTMLInputElement[]) {
    if (el.dataset?.multiName) {
      multi.add(el.dataset.multiName);
      out[el.dataset.multiName] = fd.getAll(el.dataset.multiName);
    }
  }
  for (const el of Array.from(form.elements) as HTMLInputElement[]) {
    if (!el.name || multi.has(el.name)) continue;
    if (el.type === "checkbox") out[el.name] = el.checked;
    else if (el instanceof HTMLSelectElement && el.multiple) out[el.name] = Array.from(el.selectedOptions).map((o) => o.value);
    else if (el.type !== "file" && !(el.name in out)) out[el.name] = fd.get(el.name) ?? "";
  }
  return out;
}

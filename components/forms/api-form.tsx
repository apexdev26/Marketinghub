"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { AlertCircle } from "lucide-react";
import { api, ClientApiError, formToObject } from "@/lib/client-api";
import { useToast } from "@/components/ui/client";
import { humanize } from "@/lib/utils";

/**
 * Generic JSON form: serialises inputs, sends to a REST endpoint, shows
 * server validation errors, toasts on success and refreshes server data.
 */
export function ApiForm({
  url,
  method = "POST",
  children,
  footer,
  transform,
  onSuccess,
  successMessage = "Saved",
  className,
  id,
}: {
  url: string;
  method?: "POST" | "PATCH" | "PUT";
  children: ReactNode;
  footer?: (busy: boolean) => ReactNode;
  transform?: (data: Record<string, unknown>) => Record<string, unknown>;
  onSuccess?: (result: unknown) => void;
  successMessage?: string;
  className?: string;
  id?: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; fields?: Record<string, string[]> } | null>(null);

  return (
    <form
      id={id}
      className={className}
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          let body = formToObject(e.currentTarget);
          if (transform) body = transform(body);
          const result = await api(url, { method, body });
          toast("success", successMessage);
          router.refresh();
          onSuccess?.(result);
        } catch (err) {
          const e2 = err as ClientApiError;
          setError({ message: e2.message, fields: e2.fields });
        } finally {
          setBusy(false);
        }
      }}
    >
      {error && (
        <div className="mb-4 flex gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700" role="alert">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <div>
            <p className="font-medium">{error.message}</p>
            {error.fields && (
              <ul className="mt-1 list-disc pl-4 text-xs">
                {Object.entries(error.fields).map(([k, v]) => (
                  <li key={k}>
                    {humanize(k)}: {v.join(", ")}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
      {children}
      {footer?.(busy)}
    </form>
  );
}

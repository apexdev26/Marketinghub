"use client";

import { AlertTriangle } from "lucide-react";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center text-center">
      <span className="rounded-full bg-rose-50 p-3 text-rose-600">
        <AlertTriangle className="size-5" />
      </span>
      <h2 className="mt-3 text-lg font-semibold">Something went wrong</h2>
      <p className="mt-1 max-w-md text-sm text-muted">The error has been logged{error.digest ? ` (ref ${error.digest})` : ""}. Try again, and contact an administrator if it keeps happening.</p>
      <button onClick={reset} className="mt-5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">
        Try again
      </button>
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Refreshes the page every few seconds while a site scan is running (stops after ~3 minutes). */
export function ScanPoller() {
  const router = useRouter();
  useEffect(() => {
    let n = 0;
    const t = setInterval(() => {
      if (++n > 45) return clearInterval(t);
      router.refresh();
    }, 4000);
    return () => clearInterval(t);
  }, [router]);
  return null;
}

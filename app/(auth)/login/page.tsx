import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/session";
import { LoginForm } from "./login-form";
import { getBranding } from "@/lib/branding";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (await getSessionUser()) redirect("/dashboard");
  const { next } = await searchParams;
  // Only same-site relative paths: reject "//host", "/\host", and control characters (open-redirect protection).
  const safeNext = next && /^\/(?![/\\])[^\\\s\x00-\x1f]*$/.test(next) ? next : "/dashboard";
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Welcome back</h1>
      <p className="mb-8 mt-1 text-sm text-muted">Sign in to your {(await getBranding()).appName} workspace.</p>
      <LoginForm next={safeNext} />
    </>
  );
}

import Link from "next/link";
import { Database } from "lucide-react";
import { RecordsPage } from "@/components/seo/records-page";
import { requirePageUser } from "@/lib/auth/session";
import { guestPostReport } from "@/lib/seo/actions";
import { getActiveCompanyId } from "@/lib/context";
import { Card, CardHeader, Table, Td, Th, buttonClass } from "@/components/ui";

export const metadata = { title: "Guest posts" };

export default async function GuestPostsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  const companyId = sp.companyId === "all" ? undefined : (sp.companyId ?? (await getActiveCompanyId(user)));
  const report = await guestPostReport(user, { companyId });
  return (
    <>
      <RecordsPage
        resource="guest-posts"
        searchParams={sp}
        views={[{ key: "mine", label: "Assigned to me" }]}
        actions={
          <Link href="/seo/guest-sites" className={buttonClass("secondary")}>
            <Database className="size-4" /> Publisher database
          </Link>
        }
      />
      <Card className="mt-6">
        <CardHeader title="Client-wise publication report" description="Live guest posts (published + verified) per company, all time. Lost posts are shown separately and excluded from spend." />
        {report.length ? (
          <Table>
            <thead>
              <tr>
                <Th>Company</Th>
                <Th className="text-right">Live posts</Th>
                <Th className="text-right">Of which verified</Th>
                <Th className="text-right">Lost</Th>
                <Th className="text-right">Avg. site authority</Th>
                <Th className="text-right">Spend (live posts)</Th>
              </tr>
            </thead>
            <tbody>
              {report.map((r) => (
                <tr key={r.companyId}>
                  <Td className="font-medium">{r.company}</Td>
                  <Td className="text-right tabular-nums">{r.published}</Td>
                  <Td className="text-right tabular-nums">{r.verified}</Td>
                  <Td className="text-right tabular-nums">{r.lost}</Td>
                  <Td className="text-right tabular-nums">{r.avgAuthority ?? "—"}</Td>
                  <Td className="text-right tabular-nums">{r.cost.toLocaleString(undefined, { maximumFractionDigits: 2 })}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <p className="px-5 py-6 text-sm text-muted">No published guest posts yet.</p>
        )}
      </Card>
    </>
  );
}

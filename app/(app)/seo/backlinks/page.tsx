import Link from "next/link";
import { X } from "lucide-react";
import { RecordsPage } from "@/components/seo/records-page";

export const metadata = { title: "Backlinks" };

export default async function BacklinksPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return (
    <RecordsPage
      resource="backlinks"
      searchParams={sp}
      views={[
        { key: "mine", label: "Assigned to me" },
        { key: "unverified", label: "Published, not yet verified" },
        { key: "lost", label: "Lost links" },
      ]}
    >
      {sp.refDomain && (
        <div className="mb-4 flex items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm">
          Showing links from <b>{sp.refDomain}</b>
          <Link href="/seo/backlinks" className="ml-auto rounded p-1 text-brand-700 hover:bg-brand-100" aria-label="Clear">
            <X className="size-4" />
          </Link>
        </div>
      )}
      <p className="mb-4 text-xs text-muted">
        “Verify” fetches the linking page and confirms the link to your destination URL and its rel type. Published &amp; verified links are re-checked weekly; links that disappear are marked <b>Lost</b> and the team is notified.
      </p>
    </RecordsPage>
  );
}

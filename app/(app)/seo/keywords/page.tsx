import { RecordsPage } from "@/components/seo/records-page";
import { KeywordSuggestButton } from "@/components/seo/keyword-suggest";
import { getActiveCompanyId } from "@/lib/context";
import { requirePageUser } from "@/lib/auth/session";

export const metadata = { title: "Keywords" };

export default async function KeywordsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const user = await requirePageUser();
  const companyId = sp.companyId && sp.companyId !== "all" ? sp.companyId : await getActiveCompanyId(user);
  return (
    <RecordsPage
      resource="keywords"
      searchParams={sp}
      actions={<KeywordSuggestButton defaultCompanyId={companyId} />}
      views={[
        { key: "mine", label: "Assigned to me" },
        { key: "ranking", label: "Ranking (top 100)" },
        { key: "top10", label: "Top 10" },
      ]}
    >
      <p className="mb-4 text-xs text-muted">
        Volume, difficulty and CPC show a <b>Live API</b> badge when fetched from DataForSEO and <b>Manual entry</b> otherwise. Select keywords to update metrics or check live rankings; ranks can also be recorded manually.
      </p>
    </RecordsPage>
  );
}

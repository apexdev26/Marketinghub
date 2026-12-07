import { RecordsPage } from "@/components/seo/records-page";

export const metadata = { title: "On-page SEO" };

export default async function PagesInventory({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  return (
    <RecordsPage resource="pages" searchParams={await searchParams} views={[{ key: "mine", label: "Assigned to me" }]}>
      <p className="mb-4 text-xs text-muted">
        Every page gets a 16-point SEO checklist. Open a page to run a live on-page analysis and PageSpeed / Core Web Vitals test. Tip: run a site audit and use “Add crawled pages to inventory” to populate this list.
      </p>
    </RecordsPage>
  );
}

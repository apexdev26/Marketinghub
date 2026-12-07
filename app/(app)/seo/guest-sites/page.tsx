import { RecordsPage } from "@/components/seo/records-page";

export const metadata = { title: "Guest post sites" };

export default async function GuestSitesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  return (
    <RecordsPage resource="guest-sites" searchParams={await searchParams}>
      <p className="mb-4 text-xs text-muted">Shared publisher database used by every company. Traffic is always an estimate; note which provider an authority score comes from (e.g. “DR (Ahrefs)”).</p>
    </RecordsPage>
  );
}

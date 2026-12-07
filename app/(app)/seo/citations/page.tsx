import { RecordsPage } from "@/components/seo/records-page";

export const metadata = { title: "Citations" };

export default async function CitationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  return <RecordsPage resource="citations" searchParams={await searchParams} views={[{ key: "mine", label: "Assigned to me" }]} />;
}

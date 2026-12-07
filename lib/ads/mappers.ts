// Pure mappers for Google Ads API (GAQL search) rows. Unit-tested in tests/units.test.ts.

/** int64 values arrive as strings; money is in micros (1,000,000 = 1 unit of the account currency). */
export const micros = (v: string | number | null | undefined) => (v == null || v === "" ? 0 : Number(v) / 1e6);
const int = (v: string | number | null | undefined) => (v == null || v === "" ? 0 : Math.round(Number(v)));

export type GadsMetrics = { costMicros?: string; impressions?: string; clicks?: string; conversions?: number | string; conversionsValue?: number | string };

export function mapGadsMetrics(m: GadsMetrics | undefined) {
  return {
    spend: Math.round(micros(m?.costMicros) * 100) / 100,
    impressions: int(m?.impressions),
    clicks: int(m?.clicks),
    conversions: m?.conversions != null ? Number(m.conversions) : null,
    conversionValue: m?.conversionsValue != null ? Math.round(Number(m.conversionsValue) * 100) / 100 : null,
  };
}

/** Google Ads customer ids are shown as 123-456-7890 but sent as digits. */
export const normalizeCustomerId = (s: string) => s.replace(/\D/g, "");
export const formatCustomerId = (s: string) => {
  const d = normalizeCustomerId(s);
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : d;
};

/** Derived ad KPIs; null when the denominator is zero (never shown as 0%). */
export function adKpis(t: { spend: number; impressions: number; clicks: number; conversions: number | null; conversionValue: number | null; leads: number | null }) {
  const div = (a: number | null, b: number) => (a == null || !b ? null : a / b);
  return {
    ctr: div(t.clicks, t.impressions),
    cpc: div(t.spend, t.clicks),
    cpm: t.impressions ? (t.spend / t.impressions) * 1000 : null,
    costPerConversion: t.conversions ? t.spend / t.conversions : null,
    costPerLead: t.leads ? t.spend / t.leads : null,
    roas: t.conversionValue != null && t.spend ? t.conversionValue / t.spend : null,
  };
}

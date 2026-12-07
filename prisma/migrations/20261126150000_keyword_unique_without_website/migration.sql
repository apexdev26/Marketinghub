-- The composite unique (companyId, websiteId, keyword, location) does not stop duplicates when websiteId IS NULL
-- (NULLs are distinct in PostgreSQL). This partial index closes that gap; works on PostgreSQL 14+.
CREATE UNIQUE INDEX "Keyword_company_keyword_location_no_website_key"
  ON "Keyword" ("companyId", "keyword", "location")
  WHERE "websiteId" IS NULL;

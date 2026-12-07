-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'COMPETITOR_ALERT';

-- DropForeignKey
ALTER TABLE "CompetitorSnapshot" DROP CONSTRAINT "CompetitorSnapshot_competitorId_fkey";

-- AlterTable
ALTER TABLE "Competitor" ADD COLUMN     "adCountries" TEXT[],
ADD COLUMN     "adSearchTerms" TEXT,
ADD COLUMN     "adsError" TEXT,
ADD COLUMN     "adsSyncedAt" TIMESTAMP(3),
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "facebookPageId" TEXT,
ADD COLUMN     "facebookPageName" TEXT,
ADD COLUMN     "googleAdsTask" TEXT,
ADD COLUMN     "googleAdsTaskAt" TIMESTAMP(3),
ADD COLUMN     "googleAdvertiserId" TEXT,
ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "metricsAt" TIMESTAMP(3),
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL;

-- AlterTable
ALTER TABLE "CompetitorAd" DROP COLUMN "body",
DROP COLUMN "capturedAt",
DROP COLUMN "creativeUrl",
DROP COLUMN "headline",
ADD COLUMN     "advertiserId" TEXT,
ADD COLUMN     "advertiserName" TEXT,
ADD COLUMN     "bodies" TEXT[],
ADD COLUMN     "captions" TEXT[],
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "currency" TEXT,
ADD COLUMN     "descriptions" TEXT[],
ADD COLUMN     "euReach" INTEGER,
ADD COLUMN     "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "format" TEXT,
ADD COLUMN     "impressionsLower" INTEGER,
ADD COLUMN     "impressionsUpper" INTEGER,
ADD COLUMN     "languages" TEXT[],
ADD COLUMN     "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "libraryUrl" TEXT,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "previewUrl" TEXT,
ADD COLUMN     "provider" TEXT,
ADD COLUMN     "publisherPlatforms" TEXT[],
ADD COLUMN     "spendLower" DOUBLE PRECISION,
ADD COLUMN     "spendUpper" DOUBLE PRECISION,
ADD COLUMN     "themes" TEXT[],
ADD COLUMN     "titles" TEXT[],
ALTER COLUMN "externalId" SET NOT NULL;

-- DropTable
DROP TABLE "CompetitorSnapshot";

-- CreateTable
CREATE TABLE "DomainSnapshot" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "provider" TEXT NOT NULL,
    "source" "DataSource" NOT NULL,
    "organicKeywords" INTEGER,
    "organicTop3" INTEGER,
    "organicTop10" INTEGER,
    "organicTraffic" DOUBLE PRECISION,
    "organicTrafficValue" DOUBLE PRECISION,
    "backlinks" INTEGER,
    "referringDomains" INTEGER,
    "nofollowBacklinks" INTEGER,
    "domainRank" INTEGER,
    "rankScale" TEXT,
    "spamScore" INTEGER,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DomainSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DomainKeyword" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "url" TEXT,
    "searchVolume" INTEGER,
    "cpc" DOUBLE PRECISION,
    "difficulty" INTEGER,
    "etv" DOUBLE PRECISION,
    "intent" TEXT,
    "provider" TEXT NOT NULL,
    "source" "DataSource" NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DomainKeyword_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DomainPage" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "etv" DOUBLE PRECISION,
    "keywords" INTEGER,
    "top3" INTEGER,
    "top10" INTEGER,
    "provider" TEXT NOT NULL,
    "source" "DataSource" NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DomainPage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SiteScan" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "pagesAnalyzed" INTEGER NOT NULL DEFAULT 0,
    "sitemapUrls" INTEGER,
    "data" JSONB,
    "error" TEXT,
    "triggeredById" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "SiteScan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompetitorRank" (
    "id" TEXT NOT NULL,
    "competitorId" TEXT NOT NULL,
    "keywordId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "position" DOUBLE PRECISION,
    "url" TEXT,
    "source" "DataSource" NOT NULL,
    "provider" TEXT,

    CONSTRAINT "CompetitorRank_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BacklinkCheck" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "source" "DataSource" NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'COMPLETED',
    "summary" JSONB,
    "anchors" JSONB,
    "error" TEXT,
    "truncated" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BacklinkCheck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BacklinkCheckLink" (
    "id" TEXT NOT NULL,
    "checkId" TEXT NOT NULL,
    "urlFrom" TEXT NOT NULL,
    "domainFrom" TEXT NOT NULL,
    "urlTo" TEXT NOT NULL,
    "anchor" TEXT,
    "dofollow" BOOLEAN,
    "rel" TEXT[],
    "itemType" TEXT,
    "domainFromRank" INTEGER,
    "firstSeen" TIMESTAMP(3),
    "lastSeen" TIMESTAMP(3),
    "isNew" BOOLEAN NOT NULL DEFAULT false,
    "isLost" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "BacklinkCheckLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BacklinkCheckDomain" (
    "id" TEXT NOT NULL,
    "checkId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "backlinks" INTEGER,
    "dofollow" INTEGER,
    "rank" INTEGER,
    "firstSeen" TIMESTAMP(3),
    "lostDate" TIMESTAMP(3),

    CONSTRAINT "BacklinkCheckDomain_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DomainSnapshot_companyId_domain_idx" ON "DomainSnapshot"("companyId", "domain");

-- CreateIndex
CREATE UNIQUE INDEX "DomainSnapshot_companyId_domain_date_provider_key" ON "DomainSnapshot"("companyId", "domain", "date", "provider");

-- CreateIndex
CREATE INDEX "DomainKeyword_companyId_location_keyword_idx" ON "DomainKeyword"("companyId", "location", "keyword");

-- CreateIndex
CREATE UNIQUE INDEX "DomainKeyword_companyId_domain_location_keyword_key" ON "DomainKeyword"("companyId", "domain", "location", "keyword");

-- CreateIndex
CREATE UNIQUE INDEX "DomainPage_companyId_domain_location_url_key" ON "DomainPage"("companyId", "domain", "location", "url");

-- CreateIndex
CREATE INDEX "SiteScan_companyId_domain_startedAt_idx" ON "SiteScan"("companyId", "domain", "startedAt");

-- CreateIndex
CREATE INDEX "CompetitorRank_keywordId_date_idx" ON "CompetitorRank"("keywordId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "CompetitorRank_competitorId_keywordId_date_key" ON "CompetitorRank"("competitorId", "keywordId", "date");

-- CreateIndex
CREATE INDEX "BacklinkCheck_companyId_target_createdAt_idx" ON "BacklinkCheck"("companyId", "target", "createdAt");

-- CreateIndex
CREATE INDEX "BacklinkCheckLink_checkId_domainFrom_idx" ON "BacklinkCheckLink"("checkId", "domainFrom");

-- CreateIndex
CREATE UNIQUE INDEX "BacklinkCheckDomain_checkId_domain_key" ON "BacklinkCheckDomain"("checkId", "domain");

-- CreateIndex
CREATE INDEX "Competitor_companyId_isActive_idx" ON "Competitor"("companyId", "isActive");

-- CreateIndex
CREATE INDEX "CompetitorAd_competitorId_isActive_idx" ON "CompetitorAd"("competitorId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "CompetitorAd_competitorId_platform_externalId_key" ON "CompetitorAd"("competitorId", "platform", "externalId");

-- AddForeignKey
ALTER TABLE "Competitor" ADD CONSTRAINT "Competitor_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DomainSnapshot" ADD CONSTRAINT "DomainSnapshot_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DomainKeyword" ADD CONSTRAINT "DomainKeyword_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DomainPage" ADD CONSTRAINT "DomainPage_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteScan" ADD CONSTRAINT "SiteScan_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompetitorRank" ADD CONSTRAINT "CompetitorRank_competitorId_fkey" FOREIGN KEY ("competitorId") REFERENCES "Competitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompetitorRank" ADD CONSTRAINT "CompetitorRank_keywordId_fkey" FOREIGN KEY ("keywordId") REFERENCES "Keyword"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BacklinkCheck" ADD CONSTRAINT "BacklinkCheck_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BacklinkCheck" ADD CONSTRAINT "BacklinkCheck_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BacklinkCheckLink" ADD CONSTRAINT "BacklinkCheckLink_checkId_fkey" FOREIGN KEY ("checkId") REFERENCES "BacklinkCheck"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BacklinkCheckDomain" ADD CONSTRAINT "BacklinkCheckDomain_checkId_fkey" FOREIGN KEY ("checkId") REFERENCES "BacklinkCheck"("id") ON DELETE CASCADE ON UPDATE CASCADE;

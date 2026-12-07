-- DropIndex
DROP INDEX "SearchPerformance_accountId_date_query_page_country_device_key";

-- AlterTable
ALTER TABLE "AnalyticsAccount" ADD COLUMN     "accountName" TEXT,
ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "lastError" TEXT,
ADD COLUMN     "source" "DataSource" NOT NULL DEFAULT 'API',
ADD COLUMN     "syncedFrom" DATE;

-- AlterTable
ALTER TABLE "AnalyticsMetric" ADD COLUMN     "engagementSec" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "BusinessProfile" ADD COLUMN     "additionalCategories" TEXT[],
ADD COLUMN     "averageRating" DOUBLE PRECISION,
ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "lastError" TEXT,
ADD COLUMN     "mapsUrl" TEXT,
ADD COLUMN     "source" "DataSource" NOT NULL DEFAULT 'API',
ADD COLUMN     "totalReviews" INTEGER,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL;

-- AlterTable
ALTER TABLE "Review" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "repliedAt" TIMESTAMP(3),
ADD COLUMN     "replyText" TEXT,
ADD COLUMN     "updatedAtExt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ReviewResponse" ADD COLUMN     "publishError" TEXT,
ADD COLUMN     "reviewNote" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL;

-- AlterTable
ALTER TABLE "SearchConsoleAccount" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "lastError" TEXT,
ADD COLUMN     "permissionLevel" TEXT,
ADD COLUMN     "sitemaps" JSONB,
ADD COLUMN     "source" "DataSource" NOT NULL DEFAULT 'API',
ADD COLUMN     "syncedFrom" DATE;

-- AlterTable
ALTER TABLE "SearchPerformance" ADD COLUMN     "appearance" TEXT NOT NULL DEFAULT '';

-- CreateIndex
CREATE INDEX "AnalyticsMetric_accountId_dimension_date_idx" ON "AnalyticsMetric"("accountId", "dimension", "date");

-- CreateIndex
CREATE UNIQUE INDEX "BusinessProfile_companyId_externalId_key" ON "BusinessProfile"("companyId", "externalId");

-- CreateIndex
CREATE INDEX "Review_profileId_reviewedAt_idx" ON "Review"("profileId", "reviewedAt");

-- CreateIndex
CREATE INDEX "ReviewResponse_reviewId_idx" ON "ReviewResponse"("reviewId");

-- CreateIndex
CREATE INDEX "ReviewResponse_status_idx" ON "ReviewResponse"("status");

-- CreateIndex
CREATE UNIQUE INDEX "SearchPerformance_accountId_date_query_page_country_device__key" ON "SearchPerformance"("accountId", "date", "query", "page", "country", "device", "appearance");

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewResponse" ADD CONSTRAINT "ReviewResponse_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewResponse" ADD CONSTRAINT "ReviewResponse_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


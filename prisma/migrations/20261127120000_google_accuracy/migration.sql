-- AlterTable
ALTER TABLE "AnalyticsAccount" ADD COLUMN     "timeZone" TEXT;

-- AlterTable
ALTER TABLE "AnalyticsMetric" ADD COLUMN     "activeUsers" INTEGER;

-- AlterTable
ALTER TABLE "SearchConsoleAccount" ADD COLUMN     "truncated" BOOLEAN NOT NULL DEFAULT false;


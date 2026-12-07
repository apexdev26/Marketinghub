-- CreateEnum
CREATE TYPE "PostStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'REJECTED', 'APPROVED', 'SCHEDULED', 'PUBLISHING', 'PUBLISHED', 'FAILED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'POST_SUBMITTED';
ALTER TYPE "NotificationType" ADD VALUE 'POST_APPROVED';
ALTER TYPE "NotificationType" ADD VALUE 'POST_REJECTED';
ALTER TYPE "NotificationType" ADD VALUE 'POST_PUBLISHED';
ALTER TYPE "NotificationType" ADD VALUE 'POST_FAILED';

-- DropIndex
DROP INDEX "AdAccount_platform_externalId_key";

-- DropIndex
DROP INDEX "SocialPost_accountId_scheduledAt_idx";

-- AlterTable
ALTER TABLE "AdAccount" ADD COLUMN     "budgetAlertMonth" TEXT,
ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "lastError" TEXT,
ADD COLUMN     "loginCustomerId" TEXT,
ADD COLUMN     "monthlyBudget" DECIMAL(12,2),
ADD COLUMN     "source" "DataSource" NOT NULL DEFAULT 'API',
ADD COLUMN     "status" TEXT,
ADD COLUMN     "syncedFrom" DATE,
ADD COLUMN     "timeZone" TEXT;

-- AlterTable
ALTER TABLE "AdCampaign" ADD COLUMN     "biddingStrategy" TEXT,
ADD COLUMN     "channelType" TEXT,
ADD COLUMN     "endDate" DATE,
ADD COLUMN     "lifetimeBudget" DECIMAL(12,2),
ADD COLUMN     "removed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "startDate" DATE,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL;

-- AlterTable
ALTER TABLE "AdMetric" ADD COLUMN     "linkClicks" INTEGER,
ADD COLUMN     "videoViews" INTEGER;

-- AlterTable
ALTER TABLE "SocialAccount" ADD COLUMN     "businessId" TEXT,
ADD COLUMN     "businessName" TEXT,
ADD COLUMN     "category" TEXT,
ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "followers" INTEGER,
ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "lastError" TEXT,
ADD COLUMN     "pageTasks" TEXT[],
ADD COLUMN     "pageToken" TEXT,
ADD COLUMN     "pictureUrl" TEXT,
ADD COLUMN     "source" "DataSource" NOT NULL DEFAULT 'API',
ADD COLUMN     "syncedFrom" DATE,
ADD COLUMN     "unavailableMetrics" TEXT[];

-- AlterTable
ALTER TABLE "SocialMetric" ADD COLUMN     "newFollowers" INTEGER,
ADD COLUMN     "pageViews" INTEGER;

-- AlterTable
ALTER TABLE "SocialPost" DROP COLUMN "mediaKeys",
ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "clicks" INTEGER,
ADD COLUMN     "comments" INTEGER,
ADD COLUMN     "companyId" TEXT NOT NULL,
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "impressions" INTEGER,
ADD COLUMN     "link" TEXT,
ADD COLUMN     "metricsAt" TIMESTAMP(3),
ADD COLUMN     "metricsSource" "DataSource",
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'PLATFORM',
ADD COLUMN     "permalink" TEXT,
ADD COLUMN     "publishAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "publishError" TEXT,
ADD COLUMN     "reach" INTEGER,
ADD COLUMN     "reactions" INTEGER,
ADD COLUMN     "reviewNote" TEXT,
ADD COLUMN     "shares" INTEGER,
ADD COLUMN     "submittedAt" TIMESTAMP(3),
ADD COLUMN     "title" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "videoViews" INTEGER,
DROP COLUMN "status",
ADD COLUMN     "status" "PostStatus" NOT NULL DEFAULT 'DRAFT';

-- CreateTable
CREATE TABLE "SocialMedia" (
    "id" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SocialMedia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdGroup" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT,
    "dailyBudget" DECIMAL(12,2),
    "removed" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "AdGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Ad" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "adGroupExternalId" TEXT,
    "externalId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT,
    "type" TEXT,
    "headline" TEXT,
    "removed" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Ad_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdKeyword" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "adGroupExternalId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "matchType" TEXT,
    "status" TEXT,
    "qualityScore" INTEGER,
    "removed" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "AdKeyword_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdSearchTerm" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "adGroupExternalId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "term" TEXT NOT NULL,
    "matchType" TEXT,
    "status" TEXT,
    "impressions" INTEGER NOT NULL,
    "clicks" INTEGER NOT NULL,
    "spend" DECIMAL(12,2) NOT NULL,
    "conversions" DOUBLE PRECISION,
    "conversionValue" DECIMAL(12,2),

    CONSTRAINT "AdSearchTerm_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SocialMedia_postId_idx" ON "SocialMedia"("postId");

-- CreateIndex
CREATE UNIQUE INDEX "AdGroup_campaignId_externalId_key" ON "AdGroup"("campaignId", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "Ad_campaignId_externalId_key" ON "Ad"("campaignId", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "AdKeyword_campaignId_adGroupExternalId_externalId_key" ON "AdKeyword"("campaignId", "adGroupExternalId", "externalId");

-- CreateIndex
CREATE INDEX "AdSearchTerm_campaignId_date_idx" ON "AdSearchTerm"("campaignId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "AdAccount_companyId_platform_externalId_key" ON "AdAccount"("companyId", "platform", "externalId");

-- CreateIndex
CREATE INDEX "AdMetric_campaignId_level_date_idx" ON "AdMetric"("campaignId", "level", "date");

-- CreateIndex
CREATE UNIQUE INDEX "SocialAccount_companyId_platform_externalId_key" ON "SocialAccount"("companyId", "platform", "externalId");

-- CreateIndex
CREATE INDEX "SocialPost_companyId_scheduledAt_idx" ON "SocialPost"("companyId", "scheduledAt");

-- CreateIndex
CREATE INDEX "SocialPost_companyId_status_idx" ON "SocialPost"("companyId", "status");

-- CreateIndex
CREATE INDEX "SocialPost_accountId_publishedAt_idx" ON "SocialPost"("accountId", "publishedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SocialPost_accountId_externalId_key" ON "SocialPost"("accountId", "externalId");

-- AddForeignKey
ALTER TABLE "SocialPost" ADD CONSTRAINT "SocialPost_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPost" ADD CONSTRAINT "SocialPost_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPost" ADD CONSTRAINT "SocialPost_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialPost" ADD CONSTRAINT "SocialPost_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SocialMedia" ADD CONSTRAINT "SocialMedia_postId_fkey" FOREIGN KEY ("postId") REFERENCES "SocialPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdGroup" ADD CONSTRAINT "AdGroup_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "AdCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ad" ADD CONSTRAINT "Ad_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "AdCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdKeyword" ADD CONSTRAINT "AdKeyword_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "AdCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdSearchTerm" ADD CONSTRAINT "AdSearchTerm_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "AdCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;


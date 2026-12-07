-- CreateEnum
CREATE TYPE "CitationStatus" AS ENUM ('PENDING', 'SUBMITTED', 'LIVE', 'NEEDS_UPDATE', 'REJECTED');

-- CreateEnum
CREATE TYPE "AuditFrequency" AS ENUM ('NONE', 'WEEKLY', 'MONTHLY');

-- DropIndex
DROP INDEX "Citation_companyId_idx";

-- AlterTable
ALTER TABLE "Backlink" ADD COLUMN     "checkResult" TEXT,
ADD COLUMN     "cost" DECIMAL(10,2),
ADD COLUMN     "lastCheckedAt" TIMESTAMP(3),
ADD COLUMN     "projectId" TEXT,
ADD COLUMN     "refDomain" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "Citation" ADD COLUMN     "authority" INTEGER,
ADD COLUMN     "category" TEXT,
ADD COLUMN     "cost" DECIMAL(10,2),
ADD COLUMN     "directoryUrl" TEXT,
ADD COLUMN     "liveAt" TIMESTAMP(3),
ADD COLUMN     "napConsistent" BOOLEAN,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "projectId" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL,
DROP COLUMN "status",
ADD COLUMN     "status" "CitationStatus" NOT NULL DEFAULT 'PENDING';

-- AlterTable
ALTER TABLE "GuestPost" ADD COLUMN     "anchorText" TEXT,
ADD COLUMN     "checkResult" TEXT,
ADD COLUMN     "contentUrl" TEXT,
ADD COLUMN     "lastCheckedAt" TIMESTAMP(3),
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "projectId" TEXT,
ADD COLUMN     "targetUrl" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL;

-- AlterTable
ALTER TABLE "GuestPostSite" ADD COLUMN     "contactUrl" TEXT,
ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "linkType" "LinkType" NOT NULL DEFAULT 'DOFOLLOW',
ADD COLUMN     "metricsSource" "DataSource" NOT NULL DEFAULT 'MANUAL',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL;

-- AlterTable
ALTER TABLE "Keyword" ADD COLUMN     "bestPosition" DOUBLE PRECISION,
ADD COLUMN     "currentPosition" DOUBLE PRECISION,
ADD COLUMN     "language" TEXT NOT NULL DEFAULT 'en',
ADD COLUMN     "metricsProvider" TEXT,
ADD COLUMN     "metricsUpdatedAt" TIMESTAMP(3),
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "pageId" TEXT,
ADD COLUMN     "previousPosition" DOUBLE PRECISION,
ADD COLUMN     "projectId" TEXT,
ADD COLUMN     "rankCheckedAt" TIMESTAMP(3),
ADD COLUMN     "rankSource" "DataSource",
ADD COLUMN     "rankedUrl" TEXT;

-- AlterTable
ALTER TABLE "SeoAudit" ADD COLUMN     "error" TEXT,
ADD COLUMN     "maxPages" INTEGER NOT NULL DEFAULT 100,
ADD COLUMN     "scheduled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "triggeredById" TEXT;

-- AlterTable
ALTER TABLE "SeoChecklistItem" ADD COLUMN     "sort" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "SeoPage" ADD COLUMN     "analysis" JSONB,
ADD COLUMN     "analyzedAt" TIMESTAMP(3),
ADD COLUMN     "companyId" TEXT NOT NULL,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "pageSpeed" JSONB,
ADD COLUMN     "pageSpeedAt" TIMESTAMP(3),
ADD COLUMN     "pageType" TEXT,
ADD COLUMN     "projectId" TEXT;

-- AlterTable
ALTER TABLE "Website" ADD COLUMN     "auditFrequency" "AuditFrequency" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "maxAuditPages" INTEGER NOT NULL DEFAULT 100,
ADD COLUMN     "nextAuditAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "SeoAuditPage" (
    "id" TEXT NOT NULL,
    "auditId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "statusCode" INTEGER,
    "redirectTo" TEXT,
    "depth" INTEGER NOT NULL DEFAULT 0,
    "loadMs" INTEGER,
    "title" TEXT,
    "metaDescription" TEXT,
    "h1Count" INTEGER,
    "wordCount" INTEGER,
    "canonical" TEXT,
    "noindex" BOOLEAN NOT NULL DEFAULT false,
    "imagesMissingAlt" INTEGER,
    "internalLinks" INTEGER,
    "externalLinks" INTEGER,

    CONSTRAINT "SeoAuditPage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SeoAuditPage_auditId_idx" ON "SeoAuditPage"("auditId");

-- CreateIndex
CREATE INDEX "Backlink_companyId_refDomain_idx" ON "Backlink"("companyId", "refDomain");

-- CreateIndex
CREATE UNIQUE INDEX "Backlink_companyId_sourceUrl_destinationUrl_key" ON "Backlink"("companyId", "sourceUrl", "destinationUrl");

-- CreateIndex
CREATE INDEX "Citation_companyId_status_idx" ON "Citation"("companyId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Citation_companyId_directory_key" ON "Citation"("companyId", "directory");

-- CreateIndex
CREATE INDEX "Keyword_projectId_idx" ON "Keyword"("projectId");

-- CreateIndex
CREATE INDEX "SeoPage_companyId_status_idx" ON "SeoPage"("companyId", "status");

-- AddForeignKey
ALTER TABLE "SeoPage" ADD CONSTRAINT "SeoPage_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeoPage" ADD CONSTRAINT "SeoPage_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeoPage" ADD CONSTRAINT "SeoPage_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SeoAuditPage" ADD CONSTRAINT "SeoAuditPage_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "SeoAudit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Keyword" ADD CONSTRAINT "Keyword_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Keyword" ADD CONSTRAINT "Keyword_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "SeoPage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Keyword" ADD CONSTRAINT "Keyword_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Backlink" ADD CONSTRAINT "Backlink_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Backlink" ADD CONSTRAINT "Backlink_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuestPost" ADD CONSTRAINT "GuestPost_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuestPost" ADD CONSTRAINT "GuestPost_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Citation" ADD CONSTRAINT "Citation_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Citation" ADD CONSTRAINT "Citation_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


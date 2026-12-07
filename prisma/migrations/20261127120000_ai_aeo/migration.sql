-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'AI_SUBMITTED';
ALTER TYPE "NotificationType" ADD VALUE 'AI_APPROVED';
ALTER TYPE "NotificationType" ADD VALUE 'AI_REJECTED';
ALTER TYPE "NotificationType" ADD VALUE 'AEO_CHANGE';

-- DropIndex
DROP INDEX "AeoPrompt_companyId_idx";

-- AlterTable
ALTER TABLE "AeoPrompt" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "lastCheckedAt" TIMESTAMP(3),
ADD COLUMN     "location" TEXT,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'manual',
ADD COLUMN     "platforms" "AeoPlatform"[],
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "websiteId" TEXT;

-- AlterTable
ALTER TABLE "AeoResult" ADD COLUMN     "answer" TEXT,
ADD COLUMN     "answered" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "brandFirstAt" INTEGER,
ADD COLUMN     "brandMentions" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "citations" JSONB,
ADD COLUMN     "citedDomains" TEXT[],
ADD COLUMN     "competitorsCited" TEXT[],
ADD COLUMN     "error" TEXT,
ADD COLUMN     "model" TEXT,
ADD COLUMN     "provider" TEXT;

-- AlterTable
ALTER TABLE "AiGeneration" ADD COLUMN     "appliedAt" TIMESTAMP(3),
ADD COLUMN     "appliedTo" TEXT,
ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "assistant" TEXT NOT NULL DEFAULT 'content',
ADD COLUMN     "context" JSONB,
ADD COLUMN     "editedOutput" TEXT,
ADD COLUMN     "refId" TEXT,
ADD COLUMN     "refType" TEXT,
ADD COLUMN     "reviewNote" TEXT,
ADD COLUMN     "submittedAt" TIMESTAMP(3),
ADD COLUMN     "title" TEXT,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "usage" JSONB;

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "brandTerms" TEXT[];

-- AlterTable
ALTER TABLE "Competitor" ADD COLUMN     "brandTerms" TEXT[];

-- CreateIndex
CREATE INDEX "AeoPrompt_companyId_isActive_idx" ON "AeoPrompt"("companyId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "AeoPrompt_companyId_prompt_key" ON "AeoPrompt"("companyId", "prompt");

-- CreateIndex
CREATE INDEX "AiGeneration_companyId_status_idx" ON "AiGeneration"("companyId", "status");

-- AddForeignKey
ALTER TABLE "AiGeneration" ADD CONSTRAINT "AiGeneration_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiGeneration" ADD CONSTRAINT "AiGeneration_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

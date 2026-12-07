-- AlterTable
ALTER TABLE "Report" ADD COLUMN     "aiSummaryId" TEXT,
ADD COLUMN     "delivery" TEXT NOT NULL DEFAULT 'NONE',
ADD COLUMN     "deliveryError" TEXT,
ADD COLUMN     "formats" TEXT[],
ADD COLUMN     "periodKind" TEXT NOT NULL DEFAULT 'CUSTOM',
ADD COLUMN     "prevEnd" DATE,
ADD COLUMN     "prevStart" DATE,
ADD COLUMN     "recipients" TEXT[],
ADD COLUMN     "scheduleId" TEXT,
ADD COLUMN     "scopeId" TEXT,
ADD COLUMN     "scopeLabel" TEXT,
ADD COLUMN     "scopeType" TEXT NOT NULL DEFAULT 'company',
ADD COLUMN     "sections" TEXT[],
ADD COLUMN     "sentAt" TIMESTAMP(3),
ALTER COLUMN "periodStart" SET DATA TYPE DATE,
ALTER COLUMN "periodEnd" SET DATA TYPE DATE;

-- AlterTable
ALTER TABLE "ReportSchedule" ADD COLUMN     "aiSummary" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "formats" TEXT[] DEFAULT ARRAY['PDF']::TEXT[],
ADD COLUMN     "intervalDays" INTEGER,
ADD COLUMN     "lastError" TEXT,
ADD COLUMN     "name" TEXT NOT NULL,
ADD COLUMN     "scopeId" TEXT,
ADD COLUMN     "scopeType" TEXT NOT NULL DEFAULT 'company',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL;

-- CreateIndex
CREATE INDEX "Report_createdAt_idx" ON "Report"("createdAt");

-- CreateIndex
CREATE INDEX "ReportSchedule_isActive_nextRunAt_idx" ON "ReportSchedule"("isActive", "nextRunAt");

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "ReportSchedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

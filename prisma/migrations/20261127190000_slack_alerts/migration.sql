-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "slackSentAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Notification_slackSentAt_createdAt_idx" ON "Notification"("slackSentAt", "createdAt");


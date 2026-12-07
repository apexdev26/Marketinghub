-- CreateIndex
CREATE INDEX "ActivityLog_createdAt_idx" ON "ActivityLog"("createdAt");

-- CreateIndex
CREATE INDEX "Backlink_companyId_updatedAt_idx" ON "Backlink"("companyId", "updatedAt");

-- CreateIndex
CREATE INDEX "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "Report_createdById_createdAt_idx" ON "Report"("createdById", "createdAt");

-- CreateIndex
CREATE INDEX "Task_companyId_completedAt_idx" ON "Task"("companyId", "completedAt");


-- AlterTable
ALTER TABLE "AiGeneration" ADD COLUMN     "editedById" TEXT;

-- AlterTable
ALTER TABLE "Backlink" ADD COLUMN     "lostAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "BacklinkCheck" ALTER COLUMN "status" SET DEFAULT 'RUNNING';

-- AlterTable
ALTER TABLE "GuestPost" ADD COLUMN     "lostAt" TIMESTAMP(3);


-- Backfill: links already LOST were last confirmed missing at their last check.
UPDATE "Backlink" SET "lostAt" = "lastCheckedAt" WHERE "status" = 'LOST' AND "lostAt" IS NULL;
UPDATE "GuestPost" SET "lostAt" = "lastCheckedAt" WHERE "status" = 'LOST' AND "lostAt" IS NULL;

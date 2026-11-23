-- Clear stale cache entries created with hardcoded 2012-01-01 before changing PK
TRUNCATE TABLE "vin_identification_cache";

-- AlterTable
ALTER TABLE "vin_identification_cache" DROP CONSTRAINT "vin_identification_cache_pkey",
ADD COLUMN "dateKey" TEXT NOT NULL,
ADD CONSTRAINT "vin_identification_cache_pkey" PRIMARY KEY ("vin", "dateKey");

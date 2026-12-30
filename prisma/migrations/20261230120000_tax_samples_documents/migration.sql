-- Only adds: existing orders and products count as standard-rated, as before.
CREATE TYPE "TaxCategory" AS ENUM ('STANDARD', 'ZERO_RATED', 'EXEMPT');
ALTER TABLE "Product" ADD COLUMN "taxCategory" "TaxCategory" NOT NULL DEFAULT 'STANDARD';
ALTER TABLE "OrderItem" ADD COLUMN "taxCategory" "TaxCategory" NOT NULL DEFAULT 'STANDARD',
  ADD COLUMN "discountFils" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Bundle" ADD COLUMN "chooseCount" INTEGER;
ALTER TABLE "Bundle" ADD CONSTRAINT "bundle_choose_count" CHECK ("chooseCount" IS NULL OR "chooseCount" BETWEEN 1 AND 12);
ALTER TABLE "Invoice" ADD COLUMN "legalNameAr" TEXT, ADD COLUMN "addressAr" TEXT;

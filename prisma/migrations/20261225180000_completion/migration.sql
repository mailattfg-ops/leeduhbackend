-- CreateEnum
CREATE TYPE "AdjustmentType" AS ENUM ('RECEIVED', 'COUNT', 'DAMAGED', 'OTHER');

-- AlterEnum
ALTER TYPE "CouponType" ADD VALUE 'FREE_DELIVERY';

-- AlterEnum
-- OPEN is renamed to REQUESTED, so existing rows are mapped. The index depends on the old type.
DROP INDEX "CustomerRequest_one_open";
CREATE TYPE "RequestStatus_new" AS ENUM ('REQUESTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'RECEIVED', 'INSPECTED', 'COMPLETED');
ALTER TABLE "CustomerRequest" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "CustomerRequest" ALTER COLUMN "status" TYPE "RequestStatus_new" USING ((CASE "status"::text WHEN 'OPEN' THEN 'REQUESTED' ELSE "status"::text END)::"RequestStatus_new");
ALTER TYPE "RequestStatus" RENAME TO "RequestStatus_old";
ALTER TYPE "RequestStatus_new" RENAME TO "RequestStatus";
DROP TYPE "RequestStatus_old";
ALTER TABLE "CustomerRequest" ALTER COLUMN "status" SET DEFAULT 'REQUESTED';

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "mfa" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Address" ADD COLUMN     "coordinates" TEXT;

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "bestseller" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "newArrival" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "seoDescriptionAr" TEXT,
ADD COLUMN     "seoTitleAr" TEXT;

-- AlterTable
ALTER TABLE "ProductVariant" ADD COLUMN     "imageId" UUID,
ADD COLUMN     "weightGrams" INTEGER;

-- AlterTable
ALTER TABLE "Inventory" ADD COLUMN     "lowNotifiedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "StockMovement" ADD COLUMN     "adjustment" "AdjustmentType";

-- AlterTable
ALTER TABLE "StockReservation" ADD COLUMN     "restocked" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "ShippingZone" ADD COLUMN     "minSubtotalFils" INTEGER,
ADD COLUMN     "restrictionsAr" TEXT,
ADD COLUMN     "restrictionsEn" TEXT;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "coordinates" TEXT,
ADD COLUMN     "deliveryTaxed" BOOLEAN;

-- AlterTable
ALTER TABLE "Coupon" ADD COLUMN     "categoryIds" UUID[] DEFAULT ARRAY[]::UUID[],
ADD COLUMN     "description" TEXT,
ADD COLUMN     "maxDiscountFils" INTEGER,
ADD COLUMN     "productIds" UUID[] DEFAULT ARRAY[]::UUID[];

-- AlterTable
ALTER TABLE "Bundle" ADD COLUMN     "endsAt" TIMESTAMP(3),
ADD COLUMN     "imageId" UUID,
ADD COLUMN     "startsAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "CustomerRequest" ADD COLUMN     "eligibleFils" INTEGER,
ADD COLUMN     "requestedFils" INTEGER,
ADD COLUMN     "returnTracking" TEXT,
ALTER COLUMN "status" SET DEFAULT 'REQUESTED';

-- AlterTable
ALTER TABLE "Shipment" ADD COLUMN     "courierReference" TEXT,
ADD COLUMN     "estimatedDelivery" DATE,
ADD COLUMN     "notes" TEXT;

-- AlterTable
ALTER TABLE "ContentPage" ADD COLUMN     "seoDescriptionAr" TEXT,
ADD COLUMN     "seoDescriptionEn" TEXT;

-- AlterTable
ALTER TABLE "RefillReminder" ADD COLUMN     "everyDays" INTEGER,
ADD COLUMN     "pausedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "CustomerRequestItem" (
    "requestId" UUID NOT NULL,
    "orderItemId" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "restocked" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "CustomerRequestItem_pkey" PRIMARY KEY ("requestId","orderItemId")
);

-- CreateTable
CREATE TABLE "Photo" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "reviewId" UUID,
    "requestId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Photo_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CustomerRequestItem_orderItemId_idx" ON "CustomerRequestItem"("orderItemId");

-- CreateIndex
CREATE UNIQUE INDEX "Photo_key_key" ON "Photo"("key");

-- CreateIndex
CREATE INDEX "Photo_reviewId_idx" ON "Photo"("reviewId");

-- CreateIndex
CREATE INDEX "Photo_requestId_idx" ON "Photo"("requestId");

-- AddForeignKey
ALTER TABLE "ProductVariant" ADD CONSTRAINT "ProductVariant_imageId_fkey" FOREIGN KEY ("imageId") REFERENCES "Media"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Bundle" ADD CONSTRAINT "Bundle_imageId_fkey" FOREIGN KEY ("imageId") REFERENCES "Media"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerRequestItem" ADD CONSTRAINT "CustomerRequestItem_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "CustomerRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerRequestItem" ADD CONSTRAINT "CustomerRequestItem_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Photo" ADD CONSTRAINT "Photo_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "Review"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Photo" ADD CONSTRAINT "Photo_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "CustomerRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Integrity rules Prisma cannot express ------------------------------------------------
CREATE UNIQUE INDEX "CustomerRequest_one_open" ON "CustomerRequest" ("orderId", "type") WHERE "status" IN ('REQUESTED', 'UNDER_REVIEW');
ALTER TABLE "CustomerRequest" ADD CONSTRAINT "CustomerRequest_amounts" CHECK (coalesce("requestedFils", 0) >= 0 AND coalesce("eligibleFils", 0) >= 0);
ALTER TABLE "CustomerRequestItem" ADD CONSTRAINT "CustomerRequestItem_quantity" CHECK ("quantity" > 0 AND "restocked" BETWEEN 0 AND "quantity");
ALTER TABLE "StockReservation" ADD CONSTRAINT "StockReservation_restocked" CHECK ("restocked" BETWEEN 0 AND "quantity");
ALTER TABLE "Photo" ADD CONSTRAINT "Photo_one_owner" CHECK (("reviewId" IS NULL) <> ("requestId" IS NULL));
ALTER TABLE "ProductVariant" ADD CONSTRAINT "ProductVariant_weight" CHECK ("weightGrams" > 0);
ALTER TABLE "ShippingZone" ADD CONSTRAINT "ShippingZone_minimum" CHECK ("minSubtotalFils" > 0);
ALTER TABLE "RefillReminder" ADD CONSTRAINT "RefillReminder_repeat" CHECK ("everyDays" BETWEEN 7 AND 365);
ALTER TABLE "Coupon" DROP CONSTRAINT "Coupon_values";
-- Compared as text: a value added to an enum cannot be used inside the same transaction.
ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_values"
  CHECK (CASE "type"::text WHEN 'FREE_DELIVERY' THEN "value" = 0 WHEN 'PERCENT' THEN "value" BETWEEN 1 AND 100 ELSE "value" > 0 END
         AND "minSubtotalFils" >= 0 AND coalesce("maxDiscountFils", 1) > 0
         AND coalesce("maxUses", 1) > 0 AND coalesce("maxPerCustomer", 1) > 0 AND "code" = upper("code"));

-- Same deny-by-default Row Level Security as the first migration, for the new tables.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t.tablename);
    END IF;
  END LOOP;
END $$;

/*
  Warnings:

  - You are about to drop the column `subCategory` on the `products` table. All the data in the column will be lost.

*/
-- DropIndex
DROP INDEX "public"."products_subCategory_idx";

-- AlterTable
ALTER TABLE "public"."products" DROP COLUMN "subCategory",
ADD COLUMN     "sub_categories" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateIndex
CREATE INDEX "products_sub_categories_idx" ON "public"."products"("sub_categories");

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "methodChangedAt" TIMESTAMP(3),
ADD COLUMN     "methodChangedById" TEXT;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_methodChangedById_fkey" FOREIGN KEY ("methodChangedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

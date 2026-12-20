-- CreateEnum
CREATE TYPE "Account" AS ENUM ('MOBILE_MONEY', 'BANK', 'CASH');

-- AlterEnum
ALTER TYPE "PaymentMethod" ADD VALUE 'BANK';

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "account" "Account" NOT NULL DEFAULT 'MOBILE_MONEY';

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "account" "Account" NOT NULL DEFAULT 'MOBILE_MONEY';

-- CreateTable
CREATE TABLE "Deposit" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "fromAccount" "Account" NOT NULL,
    "toAccount" "Account" NOT NULL,
    "amount" INTEGER NOT NULL,
    "depositDate" DATE NOT NULL,
    "note" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,
    "voidedById" TEXT,

    CONSTRAINT "Deposit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Deposit_organisationId_depositDate_idx" ON "Deposit"("organisationId", "depositDate");

-- AddForeignKey
ALTER TABLE "Deposit" ADD CONSTRAINT "Deposit_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deposit" ADD CONSTRAINT "Deposit_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deposit" ADD CONSTRAINT "Deposit_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

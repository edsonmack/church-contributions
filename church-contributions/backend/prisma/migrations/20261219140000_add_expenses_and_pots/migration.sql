-- Spending and balances. Only adds: no existing column or row is changed. Existing contribution types start in the General fund.
-- CreateEnum
CREATE TYPE "PotKind" AS ENUM ('GENERAL', 'OWN');

-- AlterTable
ALTER TABLE "ContributionType" ADD COLUMN     "budget" INTEGER,
ADD COLUMN     "potKind" "PotKind" NOT NULL DEFAULT 'GENERAL',
ADD COLUMN     "target" INTEGER;

-- AlterTable
ALTER TABLE "Organisation" ADD COLUMN     "openingBalance" INTEGER,
ADD COLUMN     "openingBalanceDate" DATE;

-- CreateTable
CREATE TABLE "Expense" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "potId" TEXT,
    "amount" INTEGER NOT NULL,
    "expenseDate" DATE NOT NULL,
    "note" TEXT NOT NULL,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,
    "voidedById" TEXT,

    CONSTRAINT "Expense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FundMove" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "fromPotId" TEXT,
    "toPotId" TEXT,
    "amount" INTEGER NOT NULL,
    "moveDate" DATE NOT NULL,
    "note" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,
    "voidedById" TEXT,

    CONSTRAINT "FundMove_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Expense_organisationId_expenseDate_idx" ON "Expense"("organisationId", "expenseDate");

-- CreateIndex
CREATE INDEX "Expense_organisationId_potId_idx" ON "Expense"("organisationId", "potId");

-- CreateIndex
CREATE INDEX "FundMove_organisationId_moveDate_idx" ON "FundMove"("organisationId", "moveDate");

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_potId_fkey" FOREIGN KEY ("potId") REFERENCES "ContributionType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Expense" ADD CONSTRAINT "Expense_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FundMove" ADD CONSTRAINT "FundMove_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FundMove" ADD CONSTRAINT "FundMove_fromPotId_fkey" FOREIGN KEY ("fromPotId") REFERENCES "ContributionType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FundMove" ADD CONSTRAINT "FundMove_toPotId_fkey" FOREIGN KEY ("toPotId") REFERENCES "ContributionType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FundMove" ADD CONSTRAINT "FundMove_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FundMove" ADD CONSTRAINT "FundMove_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- CreateTable
CREATE TABLE "Income" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "potId" TEXT,
    "amount" INTEGER NOT NULL,
    "incomeDate" DATE NOT NULL,
    "source" TEXT NOT NULL,
    "note" TEXT,
    "account" "Account" NOT NULL DEFAULT 'MOBILE_MONEY',
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,
    "voidedById" TEXT,

    CONSTRAINT "Income_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Income_organisationId_incomeDate_idx" ON "Income"("organisationId", "incomeDate");

-- CreateIndex
CREATE INDEX "Income_organisationId_potId_idx" ON "Income"("organisationId", "potId");

-- AddForeignKey
ALTER TABLE "Income" ADD CONSTRAINT "Income_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Income" ADD CONSTRAINT "Income_potId_fkey" FOREIGN KEY ("potId") REFERENCES "ContributionType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Income" ADD CONSTRAINT "Income_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Income" ADD CONSTRAINT "Income_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

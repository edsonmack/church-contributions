-- Optional month a payment is for. Existing rows stay empty, so nothing changes for them.
ALTER TABLE "Payment" ADD COLUMN "forMonth" TEXT;

-- Whether a member is in the youth group. Everyone already in the list starts as Youth; the treasurer can change any of them.
ALTER TABLE "Member" ADD COLUMN "isYouth" BOOLEAN NOT NULL DEFAULT true;

-- A member's leader position in their group, 1 to 6 (chairperson first). Empty for everyone else.
ALTER TABLE "Member" ADD COLUMN "leaderRank" INTEGER;

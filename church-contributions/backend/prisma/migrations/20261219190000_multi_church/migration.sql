-- Multi-church spaces. Only adds: no column or row is removed. Every page stays on for every group.

-- AlterTable
ALTER TABLE "Member" ADD COLUMN     "memberNumber" INTEGER;

-- AlterTable
ALTER TABLE "Organisation" ADD COLUMN     "disabledPages" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "isAdmin" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE UNIQUE INDEX "Member_organisationId_memberNumber_key" ON "Member"("organisationId", "memberNumber");


-- Number every existing member in each group alphabetically by name (1, 2, 3 ...), as the treasurer chose.
UPDATE "Member" m
SET "memberNumber" = n.num
FROM (
  SELECT "id", ROW_NUMBER() OVER (PARTITION BY "organisationId" ORDER BY lower(trim("name")), "createdAt", "id") AS num
  FROM "Member"
) n
WHERE m."id" = n."id" AND m."memberNumber" IS NULL;

-- The main admin is the treasurer who created the first group (the app's original account).
UPDATE "User"
SET "isAdmin" = true
WHERE "id" = (
  SELECT u."id"
  FROM "User" u
  JOIN "Organisation" o ON o."id" = u."organisationId"
  WHERE u."role" = 'OWNER'
  ORDER BY o."createdAt", u."createdAt"
  LIMIT 1
)
AND NOT EXISTS (SELECT 1 FROM "User" WHERE "isAdmin" = true);

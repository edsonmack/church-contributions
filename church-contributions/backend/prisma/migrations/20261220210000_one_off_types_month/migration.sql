-- One-off contributions count in a month. Give each existing one that has no month the month it was
-- created in (Dar es Salaam time). Contributions whose name starts with ADA repeat every month and stay
-- not tied to a month. Payments are not changed.
UPDATE "ContributionType"
SET "startMonth" = to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Africa/Dar_es_Salaam', 'YYYY-MM')
WHERE "startMonth" IS NULL
  AND "name" !~* '^\s*ADA([^A-Za-z]|$)';

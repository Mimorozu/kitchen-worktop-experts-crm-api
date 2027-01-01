-- First visit time (HH:MM) on the lead, and the first visit date and time copied to the job. Nullable, nothing backfilled.
ALTER TABLE "Lead" ADD COLUMN "firstVisitTime" TEXT;
ALTER TABLE "Job" ADD COLUMN "firstVisitDate" TEXT, ADD COLUMN "firstVisitTime" TEXT;

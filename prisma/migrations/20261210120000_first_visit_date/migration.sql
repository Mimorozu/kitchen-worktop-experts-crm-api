-- First visit date on leads. The new "First Visit Booked" status is a plain string, so it needs no schema change.
ALTER TABLE "Lead" ADD COLUMN "firstVisitDate" TIMESTAMP(3);

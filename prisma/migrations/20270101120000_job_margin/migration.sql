-- Stores the margin breakdown the calculator gave for each quote. Nullable, so existing leads and jobs stay "Not recorded".
ALTER TABLE "Lead" ADD COLUMN "costPrice" DOUBLE PRECISION, ADD COLUMN "marginRate" DOUBLE PRECISION, ADD COLUMN "marginAmount" DOUBLE PRECISION;
ALTER TABLE "Job" ADD COLUMN "costPrice" DOUBLE PRECISION, ADD COLUMN "marginRate" DOUBLE PRECISION, ADD COLUMN "marginAmount" DOUBLE PRECISION;

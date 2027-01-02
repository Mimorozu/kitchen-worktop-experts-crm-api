-- Marks a job template as done with the fabricator. Defaults to not done, so existing jobs are unchanged.
ALTER TABLE "Job" ADD COLUMN "templateDone" BOOLEAN NOT NULL DEFAULT false;

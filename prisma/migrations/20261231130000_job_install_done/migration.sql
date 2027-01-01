-- Marks a job install as completed with the fabricator. Defaults to not done, so existing jobs are unchanged.
ALTER TABLE "Job" ADD COLUMN "installDone" BOOLEAN NOT NULL DEFAULT false;

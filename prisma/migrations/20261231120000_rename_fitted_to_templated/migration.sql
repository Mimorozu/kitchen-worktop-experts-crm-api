-- Job status Fitted is renamed Templated. Existing fitted jobs keep their place in the flow.
UPDATE "Job" SET "status" = 'Templated' WHERE "status" = 'Fitted';

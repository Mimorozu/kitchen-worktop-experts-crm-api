-- Jobs table: converted leads move into Job, with fabricators and purchase orders.
-- NOT RUN. Review on a copy of production before running `npx prisma migrate deploy`.

-- Material details the job needs, captured on the lead before conversion
ALTER TABLE "Lead"
  ADD COLUMN "materialThickness" TEXT,
  ADD COLUMN "materialFinish" TEXT,
  ADD COLUMN "quantity" INTEGER;

CREATE TABLE "Fabricator" (
  "id" SERIAL NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "name" TEXT NOT NULL,
  "contact" TEXT,
  "email" TEXT,
  "phone" TEXT,
  CONSTRAINT "Fabricator_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Job" (
  "id" SERIAL NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "reference" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'Booked',
  "leadId" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "phone" TEXT NOT NULL,
  "addressLine1" TEXT,
  "addressLine2" TEXT,
  "postcode" TEXT NOT NULL,
  "selectedMaterial" TEXT,
  "materialThickness" TEXT,
  "materialFinish" TEXT,
  "quantity" INTEGER,
  "quoteValue" DOUBLE PRECISION,
  "paymentAmount" DOUBLE PRECISION,
  "paymentDate" TEXT,
  "paidAt" TIMESTAMP(3),
  "invoiceNumber" TEXT,
  "invoicedAt" TIMESTAMP(3),
  "cabinetInstallDate" TEXT,
  "cabinetInstallConfirmedFor" TEXT,
  "templateDate" TEXT,
  "installDate" TEXT,
  "installCompletedSentFor" TEXT,
  "fabricatorId" INTEGER,
  CONSTRAINT "Job_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PurchaseOrder" (
  "id" SERIAL NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "number" INTEGER NOT NULL,
  "subcontractor" TEXT NOT NULL,
  "jobId" INTEGER NOT NULL,
  CONSTRAINT "PurchaseOrder_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Job_reference_key" ON "Job"("reference");
CREATE UNIQUE INDEX "Job_leadId_key" ON "Job"("leadId");
CREATE UNIQUE INDEX "Job_invoiceNumber_key" ON "Job"("invoiceNumber");
CREATE UNIQUE INDEX "PurchaseOrder_number_key" ON "PurchaseOrder"("number");

ALTER TABLE "Job" ADD CONSTRAINT "Job_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Job" ADD CONSTRAINT "Job_fabricatorId_fkey" FOREIGN KEY ("fabricatorId") REFERENCES "Fabricator"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Copy existing booked, fitted and invoiced leads into Job rows.
-- Must run BEFORE the status mapping below, which changes these lead statuses.
-- Job references start at 185 to match the existing numbering (000185 onwards).
-- Assumption: full payment was taken up front (the rule on these leads), so the payment amount is the quote value.
INSERT INTO "Job" (
  "updatedAt", "reference", "status", "leadId", "name", "email", "phone",
  "addressLine1", "addressLine2", "postcode", "selectedMaterial", "materialThickness",
  "materialFinish", "quantity", "quoteValue", "paymentAmount", "paymentDate", "paidAt",
  "invoiceNumber", "invoicedAt", "cabinetInstallDate", "templateDate", "installDate"
)
SELECT
  CURRENT_TIMESTAMP,
  184 + ROW_NUMBER() OVER (ORDER BY l."id"),
  l."status",
  l."id",
  l."name",
  l."email",
  l."phone",
  l."addressLine1",
  l."addressLine2",
  l."postcode",
  l."selectedMaterial",
  l."materialThickness",
  l."materialFinish",
  l."quantity",
  l."quoteValue",
  l."quoteValue",
  to_char(l."paidAt", 'YYYY-MM-DD'),
  l."paidAt",
  l."invoiceNumber",
  l."invoicedAt",
  to_char(l."kitchenInstallDate", 'YYYY-MM-DD'),
  to_char(l."templateDate", 'YYYY-MM-DD'),
  to_char(l."installDate", 'YYYY-MM-DD')
FROM "Lead" l
WHERE l."status" IN ('Booked', 'Fitted', 'Invoiced')
ORDER BY l."id";

-- Lead statuses now match the CRM: a booked lead is Converted (its build lives on the job)
UPDATE "Lead" SET "status" = 'Converted' WHERE "status" IN ('Booked', 'Fitted', 'Invoiced');
-- Contacted is not a status in the CRM any more; those leads go back to New
UPDATE "Lead" SET "status" = 'New' WHERE "status" = 'Contacted';

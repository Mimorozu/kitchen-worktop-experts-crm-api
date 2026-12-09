-- Job workflow: payment, quote lock, invoice number, lost reason and job checklist on leads.
ALTER TABLE "Lead"
  ADD COLUMN "lostReason" TEXT,
  ADD COLUMN "paidAt" TIMESTAMP(3),
  ADD COLUMN "quoteLockedAt" TIMESTAMP(3),
  ADD COLUMN "invoiceNumber" TEXT,
  ADD COLUMN "invoicedAt" TIMESTAMP(3),
  ADD COLUMN "orderPlaced" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "slabReceived" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "templateDone" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "cuttingDone" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "Lead_invoiceNumber_key" ON "Lead"("invoiceNumber");

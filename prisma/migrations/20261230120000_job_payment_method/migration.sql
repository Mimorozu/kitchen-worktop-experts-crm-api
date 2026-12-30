-- Records how a job was paid (Card, Bank transfer, Cash or Cheque). Nullable: existing jobs have no method yet.
ALTER TABLE "Job" ADD COLUMN "paymentMethod" TEXT;
